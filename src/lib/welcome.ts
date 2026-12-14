// Bienvenida del primer uso del panel: una tarjeta en el inicio que se oculta con "Entendido, no mostrar más".
// Se recuerda en una cookie (no hay cuentas de usuaria para guardarlo): HttpOnly, Secure, SameSite=Lax y prefijo `__Host-`
// (en local, sobre http://localhost, sin prefijo ni Secure, igual que la sesión). Sin imports de Astro (se prueba con Vitest).
import type { CookieJar } from './session';
import { cookieOptions, isLoopbackHttp } from './session';

export const WELCOME_COOKIE_DAYS = 365;
export const welcomeCookieName = (url: URL): string => (isLoopbackHttp(url) ? 'welcome' : '__Host-welcome');

/** true si ya se tocó "Entendido, no mostrar más" en este navegador. */
export const welcomeHidden = (jar: CookieJar, url: URL): boolean => jar.get(welcomeCookieName(url))?.value === '1';

export function hideWelcome(jar: CookieJar, url: URL): void {
  jar.set(welcomeCookieName(url), '1', cookieOptions(url, WELCOME_COOKIE_DAYS * 24 * 3600));
}

/** "Ver la bienvenida otra vez" (desde Ayuda): borra la marca. */
export function showWelcomeAgain(jar: CookieJar, url: URL): void {
  jar.delete(welcomeCookieName(url), { path: '/', secure: !isLoopbackHttp(url), httpOnly: true, sameSite: 'lax' });
}
