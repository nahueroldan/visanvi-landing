// Limpieza diaria (cron): eventos borrados hace más de 30 días, ventanas viejas de rate_limits y sesiones vencidas.
import type { Db } from './db';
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

export interface PurgeResult { events: number; rate_limits: number; sessions: number; form_tokens: number }

export async function purgeAll(db: Db, now: Date): Promise<PurgeResult> {
  return {
    events: await purgeDeletedEvents(db, now),
    rate_limits: await purgeRateLimits(db, now),
    sessions: await purgeExpiredSessions(db, now),
    form_tokens: await purgeFormTokens(db, now),
  };
}
