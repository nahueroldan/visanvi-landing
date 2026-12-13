// Limpieza diaria (cron): eventos y media borrados hace más de 30 días (con sus blobs), blobs huérfanos de más de
// 7 días, tokens de formulario, ventanas viejas de rate_limits, sesiones vencidas y auditoría de más de un año.
import { audit } from './audit';
import type { BlobStore } from './blob-store';
import type { Db } from './db';
import { parseMediaPathname } from './media-rules';
import { purgeRateLimits } from './ratelimit';
import { purgeExpiredSessions } from './session';

export const DELETED_RETENTION_DAYS = 30;

/** Borra para siempre los eventos de la papelera con más de `days` días. Devuelve cuántos. */
export async function purgeDeletedEvents(db: Db, now: Date, days = DELETED_RETENTION_DAYS): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `WITH d AS (DELETE FROM events WHERE status = 'deleted' AND deleted_at IS NOT NULL AND deleted_at < $1::timestamptz RETURNING 1)
     SELECT count(*)::int AS n FROM d`,
    [new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString()],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Tokens de formulario de más de 7 días (ya no pueden reenviarse). */
export async function purgeFormTokens(db: Db, now: Date, days = 7): Promise<number> {
  const rows = await db.query<{ n: number }>(
    'WITH d AS (DELETE FROM form_tokens WHERE created_at < $1::timestamptz RETURNING 1) SELECT count(*)::int AS n FROM d',
    [new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString()],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Registros de auditoría: se conservan un año (después no sirven para investigar nada y no deben crecer sin límite). */
export const AUDIT_RETENTION_DAYS = 365;

export async function purgeAuditLog(db: Db, now: Date, days = AUDIT_RETENTION_DAYS): Promise<number> {
  const rows = await db.query<{ n: number }>(
    'WITH d AS (DELETE FROM audit_log WHERE at < $1::timestamptz RETURNING 1) SELECT count(*)::int AS n FROM d',
    [new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString()],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Un blob subido hace menos de 7 días nunca es huérfano (una subida o un registro en curso, o un borrador sin guardar). */
export const ORPHAN_MIN_AGE_HOURS = 24 * 7;
/** Tope de blobs huérfanos que se borran por corrida (y de páginas de `list` que se recorren): ante un error de datos, el daño es acotado. */
export const ORPHAN_MAX_PER_RUN = 100;
/** Si los huérfanos son más de esta fracción de lo que lista el store, algo anda mal (base equivocada, filas perdidas): no se borra nada. */
export const ORPHAN_MAX_RATIO = 0.5;
export const BLOB_LIST_MAX_PAGES = 20;
const BLOB_DEL_BATCH = 50;

const pathOf = (url: string | null): string | null => {
  if (!url) return null;
  try {
    return new URL(url).pathname.slice(1);
  } catch {
    return null;
  }
};

/** Borra en lotes. Un lote que falla se cuenta y se sigue: el resto de la limpieza no depende de él. */
async function delBatches(store: BlobStore, urls: string[], label: string): Promise<{ deleted: number; errors: number }> {
  let deleted = 0;
  let errors = 0;
  for (let i = 0; i < urls.length; i += BLOB_DEL_BATCH) {
    const batch = urls.slice(i, i + BLOB_DEL_BATCH);
    try {
      await store.del(batch);
      deleted += batch.length;
    } catch (e) {
      errors++;
      console.error(`[purge] ${label}: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return { deleted, errors };
}

/**
 * Borra para siempre la media de la papelera con más de `days` días y sus blobs. Primero se borran las filas
 * (una sentencia, devuelve las URLs): así una restauración concurrente no puede dejar una fila apuntando a un
 * blob borrado. `media` cuenta las filas borradas aunque falle borrar algún blob (quedan sin fila y los recoge la
 * purga de huérfanos); cada lote fallido suma uno a `errors`.
 * Sin store (sin token) no se toca nada: las filas quedan hasta que haya con qué borrar sus archivos.
 */
export async function purgeDeletedMedia(db: Db, store: BlobStore | null, now: Date, days = DELETED_RETENTION_DAYS): Promise<{ media: number; errors: number }> {
  if (!store) return { media: 0, errors: 0 };
  const rows = await db.query<{ src: string; thumb_src: string | null; poster: string | null }>(
    `DELETE FROM media WHERE status = 'deleted' AND deleted_at IS NOT NULL AND deleted_at < $1::timestamptz RETURNING src, thumb_src, poster`,
    [new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString()],
  );
  // Solo se borran URLs de nuestro store y con la forma esperada.
  const urls = rows.flatMap((r) => [r.src, r.thumb_src, r.poster]).filter((u): u is string => {
    const p = pathOf(u);
    return !!p && parseMediaPathname(p) !== null && new URL(u!).hostname.toLowerCase() === store.host;
  });
  const { errors } = await delBatches(store, urls, 'media');
  return { media: rows.length, errors };
}

export type OrphanResult = { deleted: number; errors: number; skipped?: 'disabled' | 'no_store' | 'empty_media' | 'too_many'; orphans?: number; listed?: number };

/**
 * ¿Corre la purga de huérfanos? En producción sí, fuera de producción solo con BLOB_PURGE_ORPHANS=1, y
 * BLOB_PURGE_ORPHANS=0 la apaga siempre (por ejemplo después de restaurar la base a un punto anterior: los archivos
 * subidos desde entonces no tienen fila y parecerían huérfanos).
 */
export const orphanPurgeEnabled = (env: { VERCEL_ENV?: string; BLOB_PURGE_ORPHANS?: string }): boolean =>
  env.BLOB_PURGE_ORPHANS === '0' ? false : env.VERCEL_ENV === 'production' || env.BLOB_PURGE_ORPHANS === '1';

export interface OrphanOptions {
  /** Interruptor explícito: solo true en producción o con BLOB_PURGE_ORPHANS=1. */
  enabled: boolean;
  hours?: number;
}

/**
 * Blobs subidos hace más de `hours` horas (7 días) que ninguna fila de `media` referencia (subidas abandonadas,
 * registros fallidos, borrados que no pudieron completarse). Nunca toca los referenciados (en cualquier estado) ni
 * los recientes, ni nada fuera de `media/`. Guardas para que un error de datos no pueda vaciar el store:
 * (a) solo corre si está habilitada; (b) no corre con la tabla `media` vacía; (c) si los huérfanos son más del 50 %
 * de lo que lista el store, no borra nada; (d) tope de 100 por corrida.
 */
export async function purgeOrphanBlobs(db: Db, store: BlobStore | null, now: Date, opts: OrphanOptions = { enabled: false }): Promise<OrphanResult> {
  if (!store) return { deleted: 0, errors: 0, skipped: 'no_store' };
  if (!opts.enabled) return { deleted: 0, errors: 0, skipped: 'disabled' };
  const total = Number((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM media'))[0]?.n ?? 0);
  if (total === 0) return { deleted: 0, errors: 0, skipped: 'empty_media' };
  const refs = await db.query<{ src: string; thumb_src: string | null; poster: string | null }>('SELECT src, thumb_src, poster FROM media');
  const referenced = new Set(refs.flatMap((r) => [pathOf(r.src), pathOf(r.thumb_src), pathOf(r.poster)]).filter((p): p is string => !!p));
  const cutoff = now.getTime() - (opts.hours ?? ORPHAN_MIN_AGE_HOURS) * 3600 * 1000;
  const orphans: string[] = [];
  let listed = 0;
  let cursor: string | undefined;
  for (let page = 0; page < BLOB_LIST_MAX_PAGES; page++) {
    const r = await store.list({ prefix: 'media/', cursor });
    for (const b of r.blobs) {
      listed++;
      if (b.uploadedAt.getTime() < cutoff && parseMediaPathname(b.pathname) !== null && !referenced.has(b.pathname)) orphans.push(b.url);
    }
    if (!r.hasMore || !r.cursor) break;
    cursor = r.cursor;
  }
  if (orphans.length > listed * ORPHAN_MAX_RATIO) return { deleted: 0, errors: 0, skipped: 'too_many', orphans: orphans.length, listed };
  const { deleted, errors } = await delBatches(store, orphans.slice(0, ORPHAN_MAX_PER_RUN), 'huérfanos');
  return { deleted, errors, orphans: orphans.length, listed };
}

export interface PurgeResult {
  events: number; media: number; orphan_blobs: number; rate_limits: number; sessions: number; form_tokens: number; audit_log: number; blob_errors: number;
  /** Solo si una guarda frenó la purga de huérfanos por algo anormal (no si está desactivada o no hay store). */
  orphans_skipped?: 'too_many' | 'empty_media';
}

export interface PurgeOptions { store?: BlobStore | null; orphans?: boolean }

export async function purgeAll(db: Db, now: Date, opts: PurgeOptions = {}): Promise<PurgeResult> {
  const store = opts.store ?? null;
  const result: PurgeResult = {
    events: await purgeDeletedEvents(db, now),
    media: 0,
    orphan_blobs: 0,
    rate_limits: await purgeRateLimits(db, now),
    sessions: await purgeExpiredSessions(db, now),
    form_tokens: await purgeFormTokens(db, now),
    audit_log: await purgeAuditLog(db, now),
    blob_errors: 0,
  };
  // Un fallo del store (caído, token revocado) no frena el resto de la limpieza.
  try {
    const m = await purgeDeletedMedia(db, store, now);
    result.media = m.media;
    result.blob_errors += m.errors;
  } catch (e) {
    result.blob_errors++;
    console.error(`[purge] media: ${e instanceof Error ? e.name : 'error'}`);
  }
  try {
    const o = await purgeOrphanBlobs(db, store, now, { enabled: opts.orphans === true });
    result.orphan_blobs = o.deleted;
    result.blob_errors += o.errors;
    if (o.skipped === 'too_many' || o.skipped === 'empty_media') result.orphans_skipped = o.skipped;
    if (o.skipped === 'too_many') {
      // La guarda funcionó: no es un fallo del store, así que no suma a blob_errors (queda en orphans_skipped y en audit_log).
      await audit(db, { actor: 'cron', action: 'purge_orphans_skipped', entity: 'media', detail: { reason: 'too_many_orphans', orphans: o.orphans, listed: o.listed } });
    }
  } catch (e) {
    result.blob_errors++;
    console.error(`[purge] huérfanos: ${e instanceof Error ? e.name : 'error'}`);
  }
  return result;
}
