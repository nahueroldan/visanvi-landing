// Rate limit en Postgres: contador por ventana fija (upsert atómico sobre rate_limits).
import { createHmac } from 'node:crypto';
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

/** Borra ventanas viejas (en el callback de login y en el cron). Devuelve cuántas. */
export async function purgeRateLimits(db: Db, now: Date, keepSeconds = 3600): Promise<number> {
  const rows = await db.query<{ n: number }>(
    'WITH d AS (DELETE FROM rate_limits WHERE window_start < $1::timestamptz RETURNING 1) SELECT count(*)::int AS n FROM d',
    [new Date(now.getTime() - keepSeconds * 1000).toISOString()],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Expande IPv6 a 8 grupos de 16 bits (hex). Devuelve null si no es IPv6 válida. */
function expandIPv6(ip: string): string[] | null {
  const noZone = ip.split('%')[0]!;
  const v4 = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(noZone);
  let addr = noZone;
  if (v4) {
    const o = v4[2]!.split('.').map(Number);
    if (o.some((n) => n > 255)) return null;
    addr = `${v4[1]}${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`;
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  return groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g)) ? groups.map((g) => g.toLowerCase().padStart(4, '0')) : null;
}

/** IPv4 tal cual; IPv6 agrupada por /64 (una sola persona controla todo el /64). */
export function ipBucket(ip: string): string {
  if (!ip.includes(':')) return ip;
  const g = expandIPv6(ip);
  if (!g) return ip;
  // ::ffff:a.b.c.d es IPv4 mapeada
  if (g.slice(0, 5).every((x) => x === '0000') && g[5] === 'ffff') {
    return [parseInt(g[6]!.slice(0, 2), 16), parseInt(g[6]!.slice(2), 16), parseInt(g[7]!.slice(0, 2), 16), parseInt(g[7]!.slice(2), 16)].join('.');
  }
  return `${g.slice(0, 4).join(':')}::/64`;
}

/** Clave estable para una IP: HMAC-SHA256 con un secreto del servidor (no se guarda la IP ni se puede invertir por fuerza bruta). */
export function ipKey(prefix: string, ip: string, secret: string): string {
  return `${prefix}:${createHmac('sha256', secret).update(ipBucket(ip)).digest('hex').slice(0, 32)}`;
}
