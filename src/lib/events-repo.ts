// Repositorio de eventos del panel. Consultas parametrizadas; cada mutación escribe audit_log y marca
// site_state.dirty en la MISMA sentencia (CTE), así los tres cambios son atómicos aunque el driver sea HTTP.
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db';
import { assertEventInput, type EventInput } from './event-form';
import { dbEventSchema, type DbEvent } from './schemas';

export type EventRow = DbEvent & { deleted_on: string | null };
export type EventStatus = 'draft' | 'published';

const COLUMNS = `id, type, title, subtitle, to_char(date, 'YYYY-MM-DD') AS date,
  to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time,
  place, description, cta, whatsapp_message, reserve_url, status,
  to_char(deleted_at AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') AS deleted_on`;

function toRow(raw: Record<string, unknown>): EventRow | null {
  const r = dbEventSchema.safeParse(raw);
  return r.success ? { ...r.data, deleted_on: (raw.deleted_on as string | null) ?? null } : null;
}

/** Id legible y único: slug del título más 6 hex aleatorios. */
export function newEventId(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return `${slug || 'evento'}-${randomBytes(3).toString('hex')}`;
}

/** Fragmentos comunes: auditoría y marca de cambios pendientes, atados a las filas de `hit`. */
const trail = (actorP: string, actionP: string, detailP: string) => `
  a AS (INSERT INTO audit_log (actor, action, entity, entity_id, detail) SELECT ${actorP}, ${actionP}, 'event', id, ${detailP}::jsonb FROM hit),
  s AS (UPDATE site_state SET dirty = true, last_change_at = now() WHERE id = 1 AND EXISTS (SELECT 1 FROM hit))
  SELECT id FROM hit`;

/** `active` = borradores y publicados; `trash` = borrados (papelera). */
export async function listEvents(db: Db, scope: 'active' | 'trash' = 'active'): Promise<EventRow[]> {
  const where = scope === 'active' ? `status IN ('draft', 'published')` : `status = 'deleted'`;
  const rows = await db.query<Record<string, unknown>>(`SELECT ${COLUMNS} FROM events WHERE ${where} ORDER BY date DESC, start_time DESC, id`);
  const out: EventRow[] = [];
  for (const raw of rows) {
    const row = toRow(raw);
    if (row) out.push(row);
    else console.warn(`[admin] evento "${String(raw.id)}" con datos inválidos, se omite del listado`);
  }
  return out;
}

export async function getEvent(db: Db, id: string): Promise<EventRow | null> {
  const rows = await db.query<Record<string, unknown>>(`SELECT ${COLUMNS} FROM events WHERE id = $1`, [id]);
  return rows[0] ? toRow(rows[0]) : null;
}

/**
 * Crea un evento. Devuelve su id, o null si `token` ya se había usado (reenvío o doble clic).
 * Con token, reclamarlo y crear el evento ocurren en la misma sentencia: no hay creación sin reclamo ni al revés.
 * Lanza si los datos no cumplen el esquema.
 */
export async function createEvent(db: Db, actor: string, input: EventInput, token?: string): Promise<string | null> {
  const e = assertEventInput(input);
  const id = newEventId(e.title);
  // La forma que se guarda tiene que cumplir también el esquema de filas
  dbEventSchema.parse({ id, ...e });
  const tokenHash = token === undefined ? null : createHash('sha256').update(token).digest('hex');
  const rows = await db.query<{ id: string }>(
    `WITH claim AS (
       INSERT INTO form_tokens (token_hash) SELECT $14::text WHERE $14::text IS NOT NULL ON CONFLICT DO NOTHING RETURNING 1
     ), hit AS (
       INSERT INTO events (id, type, title, date, start_time, end_time, place, description, reserve_url, whatsapp_message, status)
       SELECT $1, $2, $3, $4::date, $5::time, $6::time, $7, $8, $9, $10, $11
       WHERE $14::text IS NULL OR EXISTS (SELECT 1 FROM claim) RETURNING id
     ), ${trail('$12', `'event_create'`, '$13')}`,
    [id, e.type, e.title, e.date, e.start_time, e.end_time, e.place, e.description, e.reserve_url, e.whatsapp_message, e.status, actor, JSON.stringify({ title: e.title }), tokenHash],
  );
  return rows[0]?.id ?? null;
}

/** Edita un evento que no esté en la papelera. false si no existe o está borrado. */
export async function updateEvent(db: Db, actor: string, id: string, input: EventInput): Promise<boolean> {
  const e = assertEventInput(input);
  dbEventSchema.parse({ id, ...e });
  const rows = await db.query(
    `WITH hit AS (
       UPDATE events SET type = $2, title = $3, date = $4, start_time = $5, end_time = $6, place = $7, description = $8,
         reserve_url = $9, whatsapp_message = $10, status = $11, updated_at = now()
       WHERE id = $1 AND status <> 'deleted' RETURNING id
     ), ${trail('$12', `'event_update'`, '$13')}`,
    [id, e.type, e.title, e.date, e.start_time, e.end_time, e.place, e.description, e.reserve_url, e.whatsapp_message, e.status, actor, JSON.stringify({ title: e.title })],
  );
  return rows.length > 0;
}

/** Pasa a borrador o publicado (no toca los de la papelera). */
export async function setEventStatus(db: Db, actor: string, id: string, status: EventStatus): Promise<boolean> {
  if (status !== 'draft' && status !== 'published') throw new Error('estado inválido');
  const rows = await db.query(
    `WITH hit AS (UPDATE events SET status = $2, updated_at = now() WHERE id = $1 AND status <> 'deleted' RETURNING id),
     ${trail('$3', `'event_status'`, '$4')}`,
    [id, status, actor, JSON.stringify({ status })],
  );
  return rows.length > 0;
}

/** Soft delete: status = deleted. Se purga a los 30 días (cron). */
export async function deleteEvent(db: Db, actor: string, id: string): Promise<boolean> {
  const rows = await db.query(
    `WITH hit AS (UPDATE events SET status = 'deleted', deleted_at = now(), updated_at = now() WHERE id = $1 AND status <> 'deleted' RETURNING id),
     ${trail('$2', `'event_delete'`, 'NULL')}`,
    [id, actor],
  );
  return rows.length > 0;
}

/** Saca de la papelera. Vuelve como borrador: publicarlo es una decisión aparte. */
export async function restoreEvent(db: Db, actor: string, id: string): Promise<boolean> {
  const rows = await db.query(
    `WITH hit AS (UPDATE events SET status = 'draft', deleted_at = NULL, updated_at = now() WHERE id = $1 AND status = 'deleted' RETURNING id),
     ${trail('$2', `'event_restore'`, 'NULL')}`,
    [id, actor],
  );
  return rows.length > 0;
}
