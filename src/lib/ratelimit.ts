// Rate limit en Postgres: contador por ventana fija (upsert atómico sobre rate_limits).
import { createHash } from 'node:crypto';
import type { Db } from './db';

export interface RateResult {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
}

/** Cuenta un intento en la ventana actual. Los intentos bloqueados también cuentan. */
export async function rateLimit(db: Db, key: string, limit: number, windowSeconds: number, now: Date): Promise<RateResult> {
  const windowMs = windowSeconds * 1000;
  const start = Math.floor(now.getTime() / windowMs) * windowMs;
  const rows = await db.query<{ count: number }>(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2::timestamptz, 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
     RETURNING count`,
    [key, new Date(start).toISOString()],
  );
  const count = Number(rows[0]?.count ?? 0);
  return {
    allowed: count <= limit,
    count,
    retryAfterSeconds: Math.max(1, Math.ceil((start + windowMs - now.getTime()) / 1000)),
  };
}

/** Borra ventanas viejas. Se llama de vez en cuando (en el callback de login). */
export async function purgeRateLimits(db: Db, now: Date, keepSeconds = 3600): Promise<void> {
  await db.query('DELETE FROM rate_limits WHERE window_start < $1::timestamptz', [new Date(now.getTime() - keepSeconds * 1000).toISOString()]);
}

/** Clave estable para una IP sin guardarla en claro. */
export function ipKey(prefix: string, ip: string): string {
  return `${prefix}:${createHash('sha256').update(ip).digest('hex').slice(0, 32)}`;
}
