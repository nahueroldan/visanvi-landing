import type { APIRoute } from 'astro';
import { Google, decodeIdToken } from 'arctic';
import { authConfig, completeLogin, oauthCookieName, redirectUri } from '../../../lib/auth';
import { getDb } from '../../../lib/db';
import { errorPage } from '../../../lib/http';
import { afterLoginPath, desdeCookieName, loginHref, safeAdminPath } from '../../../lib/return-to';
import { serverEnv } from '../../../lib/server-env';
import { isLoopbackHttp, setSessionCookie } from '../../../lib/session';

export const prerender = false;

export const GET: APIRoute = async ({ url, cookies, clientAddress, redirect }) => {
  const env = serverEnv();
  const cfg = authConfig(env);
  const db = await getDb('rw', env);
  if (!cfg || !db) return errorPage(503, 'El panel todavía no está listo', 'Falta terminar una configuración. Avisale a quien te armó la página.', { href: '/es/', label: '← Volver a la página' });

  const cookieName = oauthCookieName(url);
  const oauthCookie = cookies.get(cookieName)?.value;
  cookies.delete(cookieName, { path: '/', secure: !isLoopbackHttp(url), httpOnly: true, sameSite: 'lax' }); // de un solo uso

  const desdeName = desdeCookieName(url);
  const desde = cookies.get(desdeName)?.value;
  if (desde !== undefined) cookies.delete(desdeName, { path: '/', secure: !isLoopbackHttp(url), httpOnly: true, sameSite: 'lax' }); // de un solo uso

  // "Intentar de nuevo" conserva el destino (revalidado: la cookie es un dato no confiable).
  const retry = { href: loginHref(safeAdminPath(desde)), label: 'Intentar de nuevo' };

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
    return redirect(afterLoginPath(desde), 302);
  }
  // Mensajes genéricos: no se distingue entre email fuera de la lista, sin verificar o token inválido.
  if (result.status === 429) {
    const res = errorPage(429, 'Fue muy rápido', 'Esperá un minuto y probá de nuevo. No pasa nada.', retry);
    res.headers.set('Retry-After', String(result.retryAfterSeconds ?? 60));
    return res;
  }
  if (result.status === 400) return errorPage(400, 'No pudimos entrar', 'El pedido de acceso venció. No pasa nada: probá de nuevo.', retry);
  if (result.status === 503) return errorPage(503, 'El panel todavía no está listo', 'Falta terminar una configuración. Avisale a quien te armó la página.');
  return errorPage(403, 'Esta cuenta no tiene acceso', 'Esta cuenta de Google no puede entrar al panel. Probá con otra cuenta.', { href: '/es/', label: '← Volver a la página' });
};
