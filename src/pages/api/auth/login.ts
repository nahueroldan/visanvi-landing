import type { APIRoute } from 'astro';
import { Google, generateCodeVerifier, generateState } from 'arctic';
import { OAUTH_COOKIE_MAX_AGE, authConfig, oauthCookieName, packOauthCookie, redirectUri } from '../../../lib/auth';
import { desdeCookieName, safeAdminPath } from '../../../lib/return-to';
import { cookieOptions, isLoopbackHttp } from '../../../lib/session';
import { errorPage } from '../../../lib/http';
import { serverEnv } from '../../../lib/server-env';

export const prerender = false;

export const GET: APIRoute = ({ url, cookies, redirect }) => {
  const cfg = authConfig(serverEnv());
  if (!cfg) {
    return errorPage(503, 'El panel todavía no está listo', 'Falta terminar una configuración. Avisale a quien te armó la página.', { href: '/es/', label: '← Volver a la página' });
  }
  const state = generateState();
  const verifier = generateCodeVerifier();
  cookies.set(oauthCookieName(url), packOauthCookie(state, verifier), cookieOptions(url, OAUTH_COOKIE_MAX_AGE));
  // `?desde=` solo se acepta si es una ruta del panel válida; se guarda en una cookie para la vuelta de Google.
  const desde = safeAdminPath(url.searchParams.get('desde'));
  // Sin un destino válido se borra el que haya quedado de un intento anterior, para no volver a un lugar viejo.
  if (desde) cookies.set(desdeCookieName(url), desde, cookieOptions(url, OAUTH_COOKIE_MAX_AGE));
  else cookies.delete(desdeCookieName(url), { path: '/', secure: !isLoopbackHttp(url), httpOnly: true, sameSite: 'lax' });
  const google = new Google(cfg.clientId, cfg.clientSecret, redirectUri(url));
  // El destino de Google es fijo; el destino final se revalida en el callback (sin open redirect).
  return redirect(google.createAuthorizationURL(state, verifier, ['openid', 'email']).toString(), 302);
};
