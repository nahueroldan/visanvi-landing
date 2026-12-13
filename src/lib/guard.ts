// Lógica del middleware, sin imports de Astro para poder probarla con Vitest.
import path from 'node:path';
import type { Env } from './auth';
import { isAllowed } from './auth';
import { audit } from './audit';
import type { Db } from './db';
import { json, withHeaders } from './http';
import { isSameOrigin, isSafeMethod } from './origin';
import { rateLimit } from './ratelimit';
import type { CookieJar } from './session';
import { clearSessionCookie, deleteSessionsForEmail, getSession, readSessionToken, setSessionCookie } from './session';

export const MUTATION_LIMIT = 60; // por minuto y por sesión

export interface GuardContext {
  request: Request;
  url: URL;
  cookies: CookieJar;
  locals: { user?: { email: string; tokenHash: string } };
}

export interface GuardDeps {
  db: Db | null;
  env: Env;
  now?: () => Date;
}

/**
 * Ruta normalizada como la ve el router de Astro: decodifica el porcentaje (varias veces), colapsa
 * `//` y `..`, pasa a minúsculas y quita la barra final. Si no se puede decodificar devuelve null
 * y el llamador trata la ruta como protegida.
 */
export function normalizePath(pathname: string): string | null {
  let p = pathname;
  try {
    for (let n = 0; n < 4 && /%/.test(p); n++) p = decodeURIComponent(p);
  } catch {
    return null;
  }
  p = path.posix.normalize(p.replace(/\\/g, '/')).toLowerCase();
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

const under = (p: string, base: string) => p === base || p.startsWith(`${base}/`);

/** Solo /admin y /api pasan por el guard. Todo lo demás (sitio público) retorna de inmediato. */
export function isGuardedPath(pathname: string): boolean {
  const p = normalizePath(pathname);
  return p === null || under(p, '/admin') || under(p, '/api');
}

/** Rutas que el propio flujo de login atiende sin sesión previa. */
export const PUBLIC_AUTH_PATHS = ['/api/auth/login', '/api/auth/callback', '/api/auth/logout'];
export const isPublicAuthPath = (pathname: string): boolean => PUBLIC_AUTH_PATHS.includes(normalizePath(pathname) ?? '');

const HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export async function guard(ctx: GuardContext, deps: GuardDeps, next: () => Promise<Response>): Promise<Response> {
  if (!isGuardedPath(ctx.url.pathname)) return next();

  const now = (deps.now ?? (() => new Date()))();
  const p = normalizePath(ctx.url.pathname);
  const isApi = p === null || under(p, '/api');
  const mutating = !isSafeMethod(ctx.request.method);
  const done = (res: Response) => withHeaders(res, HEADERS);

  if (!isSameOrigin(ctx.request, ctx.url)) return done(json(403, { error: 'forbidden' }));
  if (isPublicAuthPath(ctx.url.pathname)) return done(await next());

  const unauthorized = () =>
    isApi
      ? done(json(401, { error: 'unauthorized' }))
      : done(new Response(null, { status: mutating ? 303 : 302, headers: { Location: '/api/auth/login' } }));

  const token = readSessionToken(ctx.cookies, ctx.url);
  if (!token || !deps.db) return unauthorized();

  const session = await getSession(deps.db, token, now);
  if (!session) {
    clearSessionCookie(ctx.cookies, ctx.url);
    return unauthorized();
  }
  // La allowlist se revalida en cada request: quitar un email corta todas sus sesiones al instante.
  if (!isAllowed(session.email, deps.env.ADMIN_EMAILS)) {
    await deleteSessionsForEmail(deps.db, session.email);
    await audit(deps.db, { actor: session.email, action: 'session_cut', entity: 'session', detail: { reason: 'not_in_allowlist' } });
    clearSessionCookie(ctx.cookies, ctx.url);
    return unauthorized();
  }

  if (mutating) {
    const rl = await rateLimit(deps.db, `mutation:${session.tokenHash.slice(0, 32)}`, MUTATION_LIMIT, 60, now);
    if (!rl.allowed) return done(json(429, { error: 'rate_limited' }, { 'Retry-After': String(rl.retryAfterSeconds) }));
  }
  if (session.refreshed) setSessionCookie(ctx.cookies, ctx.url, token, session.expiresAt, now);

  ctx.locals.user = { email: session.email, tokenHash: session.tokenHash };
  return done(await next());
}
