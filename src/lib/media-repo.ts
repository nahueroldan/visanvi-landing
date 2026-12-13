// Repositorio de la galería del panel. Mismo patrón que events-repo: cada mutación es UNA sentencia con CTE
// (cambio + audit_log + site_state.dirty), atómica aunque el driver sea HTTP. Consultas parametrizadas.
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db';
import type { MediaCreateInput, MediaEditInput } from './media-form';
import { mediaCreateSchema, mediaEditSchema } from './media-form';
import { dbMediaSchema, type DbMedia } from './schemas';

// La columna se llama `sort_order`; el esquema compartido la llama `order`.
export type MediaRow = Omit<DbMedia, 'order'> & { sort_order: number; deleted_on: string | null };
export type MediaStatus = 'draft' | 'published';

const COLUMNS = `id, type, category, src, thumb_src, poster, alt_es, caption, sort_order, width, height, status,
  to_char(deleted_at AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') AS deleted_on`;

function toRow(raw: Record<string, unknown>): MediaRow | null {
  const r = dbMediaSchema.safeParse({ ...raw, order: raw.sort_order });
  if (!r.success) return null;
  const { order, ...rest } = r.data;
  return { ...rest, sort_order: order, deleted_on: (raw.deleted_on as string | null) ?? null };
}

/** Id legible y único: slug del texto más 6 hex aleatorios. */
export function newMediaId(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return `${slug || 'media'}-${randomBytes(3).toString('hex')}`;
}

const trail = (actorP: string, actionP: string, detailP: string) => `
  a AS (INSERT INTO audit_log (actor, action, entity, entity_id, detail) SELECT ${actorP}, ${actionP}, 'media', id, ${detailP}::jsonb FROM hit),
  s AS (UPDATE site_state SET dirty = true, last_change_at = now() WHERE id = 1 AND EXISTS (SELECT 1 FROM hit))
  SELECT id FROM hit`;

/** `active` = borradores y publicados (por orden de la galería); `trash` = borrados. */
export async function listMedia(db: Db, scope: 'active' | 'trash' = 'active'): Promise<MediaRow[]> {
  const where = scope === 'active' ? `status IN ('draft', 'published')` : `status = 'deleted'`;
  const order = scope === 'active' ? 'sort_order, id' : 'deleted_at DESC, id';
  const rows = await db.query<Record<string, unknown>>(`SELECT ${COLUMNS} FROM media WHERE ${where} ORDER BY ${order}`);
  const out: MediaRow[] = [];
  for (const raw of rows) {
    const row = toRow(raw);
    if (row) out.push(row);
    else console.warn(`[admin] media "${String(raw.id)}" con datos inválidos, se omite del listado`);
  }
  return out;
}

export async function getMedia(db: Db, id: string): Promise<MediaRow | null> {
  const rows = await db.query<Record<string, unknown>>(`SELECT ${COLUMNS} FROM media WHERE id = $1`, [id]);
  return rows[0] ? toRow(rows[0]) : null;
}

/** Cuáles de estas URLs ya usa alguna fila de `media` (cualquier estado). Sirve para no borrar un blob en uso. */
export async function mediaUrlsInUse(db: Db, urls: string[]): Promise<string[]> {
  if (urls.length === 0) return [];
  const rows = await db.query<{ u: string }>(
    `SELECT DISTINCT u FROM (SELECT src AS u FROM media UNION ALL SELECT thumb_src FROM media UNION ALL SELECT poster FROM media) t WHERE u = ANY($1::text[])`,
    [urls],
  );
  return rows.map((r) => r.u);
}

/**
 * Registra un archivo ya subido y verificado. Devuelve su id, o null si `token` ya se había usado (doble envío).
 * Reclamar el token y crear la fila ocurren en la misma sentencia. Lanza si los datos no cumplen el esquema o si
 * alguna URL ya la usa otra fila (índices únicos de la migración 003).
 */
export async function createMedia(db: Db, actor: string, input: MediaCreateInput, token?: string): Promise<string | null> {
  const m = mediaCreateSchema.parse({ ...input, caption: input.caption ?? '', thumb_src: input.thumb_src ?? '', poster: input.poster ?? '', sort_order: String(input.sort_order), width: String(input.width), height: String(input.height) });
  const id = newMediaId(m.caption ?? m.alt_es);
  dbMediaSchema.parse({ id, ...m, order: m.sort_order });
  const tokenHash = token === undefined ? null : createHash('sha256').update(token).digest('hex');
  const rows = await db.query<{ id: string }>(
    `WITH claim AS (
       INSERT INTO form_tokens (token_hash) SELECT $13::text WHERE $13::text IS NOT NULL ON CONFLICT DO NOTHING RETURNING 1
     ), hit AS (
       INSERT INTO media (id, type, category, src, thumb_src, poster, alt_es, caption, sort_order, width, height, status)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
       WHERE $13::text IS NULL OR EXISTS (SELECT 1 FROM claim) RETURNING id
     ), ${trail('$14', `'media_create'`, '$15')}`,
    [id, m.type, m.category, m.src, m.thumb_src, m.poster, m.alt_es, m.caption, m.sort_order, m.width, m.height, m.status, tokenHash, actor, JSON.stringify({ type: m.type, category: m.category })],
  );
  return rows[0]?.id ?? null;
}

/** Edita los metadatos (no los archivos) de una media que no esté en la papelera. false si no existe o está borrada. */
export async function updateMedia(db: Db, actor: string, id: string, input: MediaEditInput): Promise<boolean> {
  const m = mediaEditSchema.parse({ ...input, caption: input.caption ?? '', sort_order: String(input.sort_order) });
  const rows = await db.query(
    `WITH hit AS (
       UPDATE media SET category = $2, alt_es = $3, caption = $4, sort_order = $5, status = $6, updated_at = now()
       WHERE id = $1 AND status <> 'deleted' RETURNING id
     ), ${trail('$7', `'media_update'`, '$8')}`,
    [id, m.category, m.alt_es, m.caption, m.sort_order, m.status, actor, JSON.stringify({ category: m.category })],
  );
  return rows.length > 0;
}

export async function setMediaStatus(db: Db, actor: string, id: string, status: MediaStatus): Promise<boolean> {
  if (status !== 'draft' && status !== 'published') throw new Error('estado inválido');
  const rows = await db.query(
    `WITH hit AS (UPDATE media SET status = $2, updated_at = now() WHERE id = $1 AND status <> 'deleted' RETURNING id),
     ${trail('$3', `'media_status'`, '$4')}`,
    [id, status, actor, JSON.stringify({ status })],
  );
  return rows.length > 0;
}

/** Soft delete: status = deleted. A los 30 días la purga borra la fila y sus blobs. */
export async function deleteMedia(db: Db, actor: string, id: string): Promise<boolean> {
  const rows = await db.query(
    `WITH hit AS (UPDATE media SET status = 'deleted', deleted_at = now(), updated_at = now() WHERE id = $1 AND status <> 'deleted' RETURNING id),
     ${trail('$2', `'media_delete'`, 'NULL')}`,
    [id, actor],
  );
  return rows.length > 0;
}

/** Saca de la papelera. Vuelve como borrador: publicarla es una decisión aparte. */
export async function restoreMedia(db: Db, actor: string, id: string): Promise<boolean> {
  const rows = await db.query(
    `WITH hit AS (UPDATE media SET status = 'draft', deleted_at = NULL, updated_at = now() WHERE id = $1 AND status = 'deleted' RETURNING id),
     ${trail('$2', `'media_restore'`, 'NULL')}`,
    [id, actor],
  );
  return rows.length > 0;
}
