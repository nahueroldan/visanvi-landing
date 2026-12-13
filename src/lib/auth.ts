// Login con Google (OIDC, código + PKCE) y allowlist de admins. Ver docs/admin-design.md.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Db } from './db';
import { audit } from './audit';
import { ipKey, purgeRateLimits, rateLimit } from './ratelimit';
import { createSession, isLoopbackHttp, purgeExpiredSessions } from './session';

export type Env = Record<string, string | undefined>;

export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
export const OAUTH_COOKIE_MAX_AGE = 600; // 10 minutos
export const CALLBACK_LIMIT = 10; // por minuto y por IP

// --- Allowlist ------------------------------------------------------------------------------

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

/** ADMIN_EMAILS separada por comas. Vacía o ausente: nadie entra. */
export function parseAllowlist(raw: string | undefined): Set<string> {
  return new Set((raw ?? '').split(',').map(normalizeEmail).filter(Boolean));
}

export const isAllowed = (email: string, raw: string | undefined): boolean => parseAllowlist(raw).has(normalizeEmail(email));

// --- Configuración --------------------------------------------------------------------------

export interface AuthConfig {
  clientId: string;
  clientSecret: string;
  /** Secreto para el HMAC de las claves de rate limit por IP. */
  rateLimitSecret: string;
}

const DEV_RATE_LIMIT_SECRET = 'dev-only-rate-limit-secret';
/** Máximo de `login_denied` escritos en audit_log por minuto y por IP. */
export const DENIED_AUDIT_LIMIT = 5;

/**
 * null si falta algo para operar el panel (Google, base o, en producción, RATE_LIMIT_SECRET): falla cerrado.
 * El sitio público no depende de esto.
 */
export function authConfig(env: Env): AuthConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret || !env.DATABASE_URL) return null;
  // El secreto por defecto solo se usa en `astro dev` explícito (DEV) y sin ninguna señal de producción.
  const flag = (v: unknown) => v === true || v === 'true' || v === '1';
  const production = env.NODE_ENV === 'production' || Boolean(env.VERCEL_ENV) || flag(env.PROD);
  const explicitDev = flag(env.DEV) && !production;
  const rateLimitSecret = env.RATE_LIMIT_SECRET?.trim() || (explicitDev ? DEV_RATE_LIMIT_SECRET : '');
  if (!rateLimitSecret) return null;
  return { clientId, clientSecret, rateLimitSecret };
}

export const redirectUri = (url: URL): string => `${url.origin}/api/auth/callback`;

// --- id_token -------------------------------------------------------------------------------

export class AuthError extends Error {}

/** Valida los claims del id_token y devuelve el email normalizado. Lanza AuthError si algo falla. */
export function verifyIdTokenClaims(claims: unknown, clientId: string, now: Date): { email: string } {
  if (typeof claims !== 'object' || claims === null) throw new AuthError('claims');
  const c = claims as Record<string, unknown>;
  if (typeof c.iss !== 'string' || !GOOGLE_ISSUERS.includes(c.iss)) throw new AuthError('iss');
  const aud = c.aud;
  if (!(aud === clientId || (Array.isArray(aud) && aud.includes(clientId)))) throw new AuthError('aud');
  if (typeof c.exp !== 'number' || c.exp * 1000 <= now.getTime()) throw new AuthError('exp');
  if (typeof c.sub !== 'string' || !c.sub) throw new AuthError('sub');
  if (typeof c.email !== 'string' || !c.email) throw new AuthError('email');
  if (c.email_verified !== true) throw new AuthError('email_verified');
  return { email: normalizeEmail(c.email) };
}

// --- state + PKCE en cookie -----------------------------------------------------------------

export const oauthCookieName = (url: URL): string => (isLoopbackHttp(url) ? 'oauth' : '__Host-oauth');

export const packOauthCookie = (state: string, verifier: string): string => `${state}.${verifier}`;

export function unpackOauthCookie(value: string | undefined): { state: string; verifier: string } | null {
  const m = /^([A-Za-z0-9_-]{16,128})\.([A-Za-z0-9_-]{43,128})$/.exec(value ?? '');
  return m ? { state: m[1]!, verifier: m[2]! } : null;
}

/** Comparación en tiempo constante (se hashea para igualar el largo). */
export function safeEqual(a: string, b: string): boolean {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
}

// --- Callback -------------------------------------------------------------------------------

export type LoginResult =
  | { ok: true; token: string; email: string; expiresAt: Date }
  | { ok: false; status: 400 | 403 | 429 | 503; reason: string; retryAfterSeconds?: number };

export interface LoginInput {
  db: Db;
  env: Env;
  now: Date;
  ip: string;
  query: { code?: string | null; state?: string | null; error?: string | null };
  oauthCookie?: string;
  /** Intercambia el código por los claims del id_token (con Google real, mockeable en tests). */
  exchange: (code: string, verifier: string) => Promise<unknown>;
}

/**
 * Completa el login. Toda falla posterior al intercambio devuelve el mismo 403 genérico
 * (cuenta no verificada, fuera de la allowlist, id_token inválido): no se revela si el email existe.
 * Fuera de la allowlist no se crea ninguna sesión.
 */
export async function completeLogin(i: LoginInput): Promise<LoginResult> {
  const cfg = authConfig(i.env);
  if (!cfg) return { ok: false, status: 503, reason: 'not_configured' };

  const rl = await rateLimit(i.db, ipKey('callback', i.ip, cfg.rateLimitSecret), CALLBACK_LIMIT, 60, i.now);
  if (!rl.allowed) return { ok: false, status: 429, reason: 'rate_limited', retryAfterSeconds: rl.retryAfterSeconds };
  await purgeRateLimits(i.db, i.now);

  const cookie = unpackOauthCookie(i.oauthCookie);
  if (i.query.error || !i.query.code || !i.query.state || !cookie || !safeEqual(i.query.state, cookie.state)) {
    return { ok: false, status: 400, reason: 'bad_state' };
  }

  // Una IP no puede inflar audit_log: pasado el límite se deja de escribir `login_denied`.
  const auditDenied = async (reason: string) => {
    const r = await rateLimit(i.db, ipKey('denied', i.ip, cfg.rateLimitSecret), DENIED_AUDIT_LIMIT, 60, i.now);
    if (r.allowed) await audit(i.db, { actor: 'anonymous', action: 'login_denied', entity: 'session', detail: { reason } });
  };

  let email: string;
  try {
    ({ email } = verifyIdTokenClaims(await i.exchange(i.query.code, cookie.verifier), cfg.clientId, i.now));
  } catch (err) {
    const reason = err instanceof AuthError ? `id_token:${err.message}` : 'exchange_failed';
    await auditDenied(reason);
    return { ok: false, status: 403, reason };
  }

  if (!isAllowed(email, i.env.ADMIN_EMAILS)) {
    await auditDenied('not_allowed');
    return { ok: false, status: 403, reason: 'not_allowed' };
  }

  await purgeExpiredSessions(i.db, i.now);
  const s = await createSession(i.db, email, i.now);
  await audit(i.db, { actor: email, action: 'login', entity: 'session' });
  return { ok: true, token: s.token, email, expiresAt: s.expiresAt };
}
