// Limpieza diaria (cron): eventos y media borrados hace más de 30 días (con sus blobs), blobs huérfanos de más de
// 24 h, tokens de formulario, ventanas viejas de rate_limits y sesiones vencidas.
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

export const ORPHAN_MIN_AGE_HOURS = 24;
/** Tope de blobs huérfanos que se borran por corrida (y de páginas de `list` que se recorren): ante un error de datos, el daño es acotado. */
export const ORPHAN_MAX_PER_RUN = 100;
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

/**
 * Borra para siempre la media de la papelera con más de `days` días y sus blobs. Primero se borran las filas
 * (una sentencia, devuelve las URLs): así una restauración concurrente no puede dejar una fila apuntando a un
 * blob borrado. Si borrar los blobs falla, quedan sin fila y los recoge `purgeOrphanBlobs` al día siguiente.
 * Sin store (sin token) no se toca nada: las filas quedan hasta que haya con qué borrar sus archivos.
 */
export async function purgeDeletedMedia(db: Db, store: BlobStore | null, now: Date, days = DELETED_RETENTION_DAYS): Promise<number> {
  if (!store) return 0;
  const rows = await db.query<{ src: string; thumb_src: string | null; poster: string | null }>(
    `DELETE FROM media WHERE status = 'deleted' AND deleted_at IS NOT NULL AND deleted_at < $1::timestamptz RETURNING src, thumb_src, poster`,
    [new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString()],
  );
  // Solo se borran URLs de nuestro store y con la forma esperada.
  const urls = rows.flatMap((r) => [r.src, r.thumb_src, r.poster]).filter((u): u is string => {
    const p = pathOf(u);
    return !!p && parseMediaPathname(p) !== null && new URL(u!).hostname.toLowerCase() === store.host;
  });
  for (let i = 0; i < urls.length; i += BLOB_DEL_BATCH) await store.del(urls.slice(i, i + BLOB_DEL_BATCH));
  return rows.length;
}

/**
 * Blobs subidos hace más de `hours` horas que ninguna fila de `media` referencia (subidas abandonadas, registros
 * fallidos, borrados que no pudieron completarse). Nunca toca los referenciados (en cualquier estado) ni los recientes
 * (una subida en curso todavía no tiene fila), ni nada fuera de `media/`.
 */
export async function purgeOrphanBlobs(db: Db, store: BlobStore | null, now: Date, hours = ORPHAN_MIN_AGE_HOURS): Promise<number> {
  if (!store) return 0;
  const refs = await db.query<{ src: string; thumb_src: string | null; poster: string | null }>('SELECT src, thumb_src, poster FROM media');
  const referenced = new Set(refs.flatMap((r) => [pathOf(r.src), pathOf(r.thumb_src), pathOf(r.poster)]).filter((p): p is string => !!p));
  const cutoff = now.getTime() - hours * 3600 * 1000;
  const orphans: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < BLOB_LIST_MAX_PAGES && orphans.length < ORPHAN_MAX_PER_RUN; page++) {
    const r = await store.list({ prefix: 'media/', cursor });
    for (const b of r.blobs) {
      if (orphans.length >= ORPHAN_MAX_PER_RUN) break;
      if (b.uploadedAt.getTime() < cutoff && parseMediaPathname(b.pathname) !== null && !referenced.has(b.pathname)) orphans.push(b.url);
    }
    if (!r.hasMore || !r.cursor) break;
    cursor = r.cursor;
  }
  for (let i = 0; i < orphans.length; i += BLOB_DEL_BATCH) await store.del(orphans.slice(i, i + BLOB_DEL_BATCH));
  return orphans.length;
}

export interface PurgeResult { events: number; media: number; orphan_blobs: number; rate_limits: number; sessions: number; form_tokens: number; blob_errors: number }

export async function purgeAll(db: Db, now: Date, store: BlobStore | null = null): Promise<PurgeResult> {
  const result: PurgeResult = {
    events: await purgeDeletedEvents(db, now),
    media: 0,
    orphan_blobs: 0,
    rate_limits: await purgeRateLimits(db, now),
    sessions: await purgeExpiredSessions(db, now),
    form_tokens: await purgeFormTokens(db, now),
    blob_errors: 0,
  };
  // Un fallo del store (caído, token revocado) no frena el resto de la limpieza.
  try {
    result.media = await purgeDeletedMedia(db, store, now);
  } catch (e) {
    result.blob_errors++;
    console.error(`[purge] media: ${e instanceof Error ? e.name : 'error'}`);
  }
  try {
    result.orphan_blobs = await purgeOrphanBlobs(db, store, now);
  } catch (e) {
    result.blob_errors++;
    console.error(`[purge] huérfanos: ${e instanceof Error ? e.name : 'error'}`);
  }
  return result;
}
