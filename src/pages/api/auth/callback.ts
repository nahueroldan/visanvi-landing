import type { APIRoute } from 'astro';
import { Google, decodeIdToken } from 'arctic';
import { authConfig, completeLogin, oauthCookieName, redirectUri } from '../../../lib/auth';
import { getDb } from '../../../lib/db';
import { errorPage } from '../../../lib/http';
import { serverEnv } from '../../../lib/server-env';
import { isLoopbackHttp, setSessionCookie } from '../../../lib/session';

export const prerender = false;

const retry = { href: '/api/auth/login', label: 'Intentar de nuevo' };

export const GET: APIRoute = async ({ url, cookies, clientAddress, redirect }) => {
  const env = serverEnv();
  const cfg = authConfig(env);
  const db = await getDb('rw', env);
  if (!cfg || !db) return errorPage(503, 'Panel no configurado', 'El panel de administración todavía no está configurado en este entorno.', { href: '/es/', label: 'Volver al sitio' });

  const cookieName = oauthCookieName(url);
  const oauthCookie = cookies.get(cookieName)?.value;
  cookies.delete(cookieName, { path: '/', secure: !isLoopbackHttp(url), httpOnly: true, sameSite: 'lax' }); // de un solo uso

  const now = new Date();
  const google = new Google(cfg.clientId, cfg.clientSecret, redirectUri(url));
  const result = await completeLogin({
    db,
    env,
    now,
    ip: clientAddress,
    query: { code: url.searchParams.get('code'), state: url.searchParams.get('state'), error: url.searchParams.get('error') },
    oauthCookie,
    exchange: async (code, verifier) => decodeIdToken((await google.validateAuthorizationCode(code, verifier)).idToken()),
  });

  if (result.ok) {
    setSessionCookie(cookies, url, result.token, result.expiresAt, now);
    return redirect('/admin', 302);
  }
  // Mensajes genéricos: no se distingue entre email fuera de la lista, sin verificar o token inválido.
  if (result.status === 429) {
    const res = errorPage(429, 'Demasiados intentos', 'Esperá un minuto y probá de nuevo.', retry);
    res.headers.set('Retry-After', String(result.retryAfterSeconds ?? 60));
    return res;
  }
  if (result.status === 400) return errorPage(400, 'No pudimos iniciar sesión', 'El pedido de acceso no es válido o venció.', retry);
  if (result.status === 503) return errorPage(503, 'Panel no configurado', 'El panel de administración todavía no está configurado en este entorno.');
  return errorPage(403, 'Sin acceso', 'Esta cuenta no tiene acceso al panel.', { href: '/es/', label: 'Volver al sitio' });
};
