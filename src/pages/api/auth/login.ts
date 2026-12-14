import type { APIRoute } from 'astro';
import { Google, generateCodeVerifier, generateState } from 'arctic';
import { OAUTH_COOKIE_MAX_AGE, authConfig, oauthCookieName, packOauthCookie, redirectUri } from '../../../lib/auth';
import { cookieOptions } from '../../../lib/session';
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
  const google = new Google(cfg.clientId, cfg.clientSecret, redirectUri(url));
  // Destino fijo del flujo: no hay parámetro de redirección (sin open redirect).
  return redirect(google.createAuthorizationURL(state, verifier, ['openid', 'email']).toString(), 302);
};
