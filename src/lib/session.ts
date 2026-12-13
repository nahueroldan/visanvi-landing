// Sesiones: token aleatorio de 256 bits en cookie; en la base solo su SHA-256.
// 30 días deslizantes con tope absoluto de 90.
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db';

export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
export const SESSION_ABSOLUTE_TTL_MS = 90 * 24 * 3600 * 1000;
/** Mínimo entre escrituras de last_seen/expires_at, para no escribir en cada request. */
export const SESSION_TOUCH_MS = 5 * 60 * 1000;

export interface Session {
  email: string;
  tokenHash: string;
  expiresAt: Date;
  /** true si se extendió la expiración: hay que renovar la cookie. */
  refreshed: boolean;
}

export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
/** 32 bytes en base64url = 43 caracteres. Descarta basura antes de tocar la base. */
export const isWellFormedToken = (token: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(token);

const iso = (d: Date) => d.toISOString();

export async function createSession(db: Db, email: string, now: Date): Promise<{ token: string; tokenHash: string; expiresAt: Date }> {
  const token = newToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await db.query(
    `INSERT INTO sessions (token_hash, email, created_at, last_seen_at, expires_at, absolute_expires_at)
     VALUES ($1, $2, $3::timestamptz, $3::timestamptz, $4::timestamptz, $5::timestamptz)`,
    [tokenHash, email, iso(now), iso(expiresAt), iso(new Date(now.getTime() + SESSION_ABSOLUTE_TTL_MS))],
  );
  return { token, tokenHash, expiresAt };
}

interface Row {
  email: string;
  last_seen_at: Date | string;
  expires_at: Date | string;
  absolute_expires_at: Date | string;
}

/** Devuelve la sesión vigente (y la desliza) o null si no existe, venció o pasó el tope. */
export async function getSession(db: Db, token: string, now: Date): Promise<Session | null> {
  if (!isWellFormedToken(token)) return null;
  const tokenHash = hashToken(token);
  const rows = await db.query<Row>(
    `SELECT email, last_seen_at, expires_at, absolute_expires_at FROM sessions
     WHERE token_hash = $1 AND expires_at > $2::timestamptz AND absolute_expires_at > $2::timestamptz`,
    [tokenHash, iso(now)],
  );
  const row = rows[0];
  if (!row) return null;
  let expiresAt = new Date(row.expires_at);
  let refreshed = false;
  if (now.getTime() - new Date(row.last_seen_at).getTime() >= SESSION_TOUCH_MS) {
    const slid = Math.min(now.getTime() + SESSION_TTL_MS, new Date(row.absolute_expires_at).getTime());
    expiresAt = new Date(slid);
    refreshed = true;
    await db.query('UPDATE sessions SET last_seen_at = $2::timestamptz, expires_at = $3::timestamptz WHERE token_hash = $1', [tokenHash, iso(now), iso(expiresAt)]);
  }
  return { email: row.email, tokenHash, expiresAt, refreshed };
}

/** Borra una sesión por su hash. Devuelve el email al que pertenecía, si existía. */
export async function deleteSession(db: Db, tokenHash: string): Promise<string | null> {
  const rows = await db.query<{ email: string }>('DELETE FROM sessions WHERE token_hash = $1 RETURNING email', [tokenHash]);
  return rows[0]?.email ?? null;
}

/** Borra todas las sesiones de un email. Devuelve cuántas. */
export async function deleteSessionsForEmail(db: Db, email: string): Promise<number> {
  const rows = await db.query('DELETE FROM sessions WHERE email = $1 RETURNING token_hash', [email]);
  return rows.length;
}

/**
 * Cierra TODAS las sesiones de TODAS las admins (por ejemplo si se perdió un celular) y deja la auditoría en la
 * misma sentencia: ocurren las dos cosas o ninguna. El detalle solo lleva totales, nunca emails ni tokens.
 */
export async function deleteAllSessions(db: Db, actor: string): Promise<{ sessions: number; people: number }> {
  const rows = await db.query<{ n: number; people: number }>(
    `WITH d AS (DELETE FROM sessions RETURNING email),
          c AS (SELECT count(*)::int AS n, count(DISTINCT email)::int AS people FROM d),
          a AS (INSERT INTO audit_log (actor, action, entity, detail)
                SELECT $1, 'revoke_all_sessions_global', 'session', jsonb_build_object('count', n, 'people', people) FROM c)
     SELECT n, people FROM c`,
    [actor],
  );
  return { sessions: Number(rows[0]?.n ?? 0), people: Number(rows[0]?.people ?? 0) };
}

/** Borra las sesiones vencidas. Devuelve cuántas. */
export async function purgeExpiredSessions(db: Db, now: Date): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `WITH d AS (DELETE FROM sessions WHERE expires_at <= $1::timestamptz OR absolute_expires_at <= $1::timestamptz RETURNING 1)
     SELECT count(*)::int AS n FROM d`,
    [iso(now)],
  );
  return Number(rows[0]?.n ?? 0);
}

// --- Cookie ---------------------------------------------------------------------------------

export interface CookieJar {
  get(name: string): { value: string } | undefined;
  set(name: string, value: string, options?: Record<string, unknown>): void;
  delete(name: string, options?: Record<string, unknown>): void;
}

/** Solo http sobre loopback (desarrollo local) usa cookies sin Secure y sin prefijo __Host-. */
export const isLoopbackHttp = (url: URL): boolean => url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

export const sessionCookieName = (url: URL): string => (isLoopbackHttp(url) ? 'session' : '__Host-session');

export function cookieOptions(url: URL, maxAgeSeconds: number) {
  return { httpOnly: true, secure: !isLoopbackHttp(url), sameSite: 'lax' as const, path: '/', maxAge: maxAgeSeconds };
}

export function setSessionCookie(jar: CookieJar, url: URL, token: string, expiresAt: Date, now: Date): void {
  const maxAge = Math.max(1, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
  jar.set(sessionCookieName(url), token, cookieOptions(url, maxAge));
}

export function clearSessionCookie(jar: CookieJar, url: URL): void {
  jar.delete(sessionCookieName(url), { path: '/', secure: !isLoopbackHttp(url), httpOnly: true, sameSite: 'lax' });
}

export const readSessionToken = (jar: CookieJar, url: URL): string | null => jar.get(sessionCookieName(url))?.value ?? null;
