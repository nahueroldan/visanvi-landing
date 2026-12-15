// Lógica del middleware, sin imports de Astro para poder probarla con Vitest.
import path from 'node:path';
import type { Env } from './auth';
import { isAllowed } from './auth';
import { nameFor } from './admin-names';
import { audit } from './audit';
import type { Db } from './db';
import { problem, withHeaders } from './http';
import { isSameOrigin, isSafeMethod } from './origin';
import { rateLimit } from './ratelimit';
import { loginHref, refererPath, safePathOf } from './return-to';
import { panelHeaders } from './security-headers';
import type { CookieJar } from './session';
import { clearSessionCookie, deleteSessionsForEmail, getSession, readSessionToken, setSessionCookie } from './session';

export const MUTATION_LIMIT = 60; // por minuto y por sesión

export interface GuardContext {
  request: Request;
  url: URL;
  /** Patrón de la ruta que Astro realmente enrutó (por ejemplo `/api/admin/events/[id]`). */
  routePattern?: string;
  cookies: CookieJar;
  locals: { user?: { email: string; tokenHash: string; name?: string } };
}

export interface GuardDeps {
  db: Db | null;
  env: Env;
  now?: () => Date;
  /** true solo en `astro dev`: permite estilos inline (ver security-headers.ts). Nunca en producción. */
  dev?: boolean;
}

/**
 * Ruta normalizada de forma agresiva: decodifica el porcentaje (varias veces), colapsa `//` y `..`,
 * pasa a minúsculas y quita la barra final. Si no se puede decodificar devuelve null.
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
const underPanel = (p: string) => under(p, '/admin') || under(p, '/api');

/** Lo mismo que hace el router de Astro (`decodeURI` una vez), para no discrepar con él. */
function astroView(pathname: string): string | null {
  try {
    return decodeURI(pathname).toLowerCase().replace(/\/+$/, '') || '/';
  } catch {
    return null;
  }
}

/**
 * Rastros de evasión en la ruta cruda: separadores o puntos codificados (`%2f`, `%5c`, `%2e`),
 * doble codificación (`%25`), barra invertida y segmentos `.` o `..`.
 */
export const hasEvasionTraces = (pathname: string): boolean => /%2f|%5c|%25|%2e|\\/i.test(pathname) || /(^|\/)\.{1,2}(\/|$)/.test(pathname);

/**
 * Por defecto TODO lo que no se pueda clasificar con certeza es protegido. Solo es pública una ruta que:
 * Astro enrutó a un patrón fuera de /admin y /api, Y cuyas vistas de la ruta cruda (cruda, decodeURI como
 * Astro, y decodificación agresiva) tampoco caen bajo /admin o /api.
 */
export function isGuardedPath(pathname: string, routePattern?: string, rawPathname: string = pathname): boolean {
  // Sin patrón enrutado no se puede clasificar con certeza: protegida.
  if (routePattern === undefined) return true;
  return underPanel(routePattern.toLowerCase()) || guardedByPath(pathname) || guardedByPath(rawPathname);
}

function guardedByPath(pathname: string): boolean {
  const views = [pathname.toLowerCase().replace(/\/+$/, '') || '/', astroView(pathname), normalizePath(pathname)];
  return views.some((v) => v === null || underPanel(v));
}

/** Rutas que el propio flujo de login atiende sin sesión previa: coincidencia exacta con el patrón enrutado. */
export const PUBLIC_AUTH_PATHS = ['/api/auth/login', '/api/auth/callback', '/api/auth/logout'];
export function isPublicAuthPath(pathname: string, routePattern?: string): boolean {
  if (routePattern !== undefined) return PUBLIC_AUTH_PATHS.includes(routePattern) && PUBLIC_AUTH_PATHS.includes(pathname.replace(/\/+$/, ''));
  return PUBLIC_AUTH_PATHS.includes(pathname.replace(/\/+$/, ''));
}

/**
 * Única ruta bajo /api que atiende sin sesión además del login: el cron diario de Vercel, que se autentica con
 * su propio secreto (`Authorization: Bearer ${CRON_SECRET}`, verificado en el endpoint). La coincidencia es
 * exacta: método GET, patrón enrutado por Astro, `url.pathname` y ruta cruda idénticos a `/api/cron/daily`
 * (sin barra final, mayúsculas, codificaciones ni segmentos extra). Cualquier variante sigue exigiendo sesión.
 */
export const CRON_PATH = '/api/cron/daily';
export function isCronPath(method: string, pathname: string, rawPath: string, routePattern?: string): boolean {
  return method === 'GET' && routePattern === CRON_PATH && pathname === CRON_PATH && rawPath === CRON_PATH;
}

function rawPathname(ctx: GuardContext): string {
  try {
    return new URL(ctx.request.url).pathname;
  } catch {
    return ctx.url.pathname;
  }
}

export async function guard(ctx: GuardContext, deps: GuardDeps, next: () => Promise<Response>): Promise<Response> {
  // Astro entrega `url.pathname` ya decodificado con decodeURI: la ruta cruda está en `request.url`.
  const rawPath = rawPathname(ctx);
  if (!isGuardedPath(ctx.url.pathname, ctx.routePattern, rawPath)) return next();

  const now = (deps.now ?? (() => new Date()))();
  const headers = panelHeaders(deps.env, deps.dev === true);
  const done = (res: Response) => withHeaders(res, headers);
  // Defensa en profundidad: nada de separadores, puntos ni doble codificación bajo /admin y /api.
  // Se revisan las dos vistas; funciona aunque se ignore el routePattern.
  if (hasEvasionTraces(ctx.url.pathname) || hasEvasionTraces(rawPath)) return done(problem(ctx.request, 400));

  const p = normalizePath(ctx.url.pathname);
  const isApi = (ctx.routePattern !== undefined && under(ctx.routePattern.toLowerCase(), '/api')) || p === null || under(p, '/api') || under(astroView(ctx.url.pathname) ?? '/api', '/api');
  const mutating = !isSafeMethod(ctx.request.method);

  if (!isSameOrigin(ctx.request, ctx.url)) return done(problem(ctx.request, 403));
  if (isPublicAuthPath(ctx.url.pathname, ctx.routePattern)) return done(await next());
  // El cron no lleva sesión: el endpoint exige CRON_SECRET (y responde 503 si no está configurado).
  if (isCronPath(ctx.request.method, ctx.url.pathname, rawPath, ctx.routePattern)) return done(await next());

  // Tras entrar de nuevo la persona vuelve al mismo lugar: la página pedida (GET) o, si fue un guardado, la página
  // de origen (Referer interno validado). Si no hay ninguna válida, el login a secas y luego el Inicio.
  const unauthorized = () => {
    const from = isApi || mutating ? refererPath(ctx.request, ctx.url) : safePathOf(ctx.url);
    const login = loginHref(from);
    return isApi
      ? done(problem(ctx.request, 401, {}, { href: login, label: 'Entrar de nuevo' }))
      : done(new Response(null, { status: mutating ? 303 : 302, headers: { Location: login } }));
  };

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
    if (!rl.allowed) return done(problem(ctx.request, 429, { 'Retry-After': String(rl.retryAfterSeconds) }));
  }
  if (session.refreshed) setSessionCookie(ctx.cookies, ctx.url, token, session.expiresAt, now);

  const name = nameFor(session.email, deps.env.ADMIN_NAMES);
  ctx.locals.user = { email: session.email, tokenHash: session.tokenHash, ...(name ? { name } : {}) };
  return done(await next());
}
