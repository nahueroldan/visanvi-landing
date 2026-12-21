// "Volver al mismo lugar" tras entrar de nuevo. El login recibe `?desde=<ruta del panel>` y, al terminar, redirige allí.
// Es una redirección con dato del cliente: se valida de forma estricta en cada paso (login, cookie, callback).
import { isLoopbackHttp } from './session';

export const LOGIN_PATH = '/api/auth/login';
const MAX_LEN = 300;
// Solo `/admin` o `/admin/<segmentos>` (letras, números, `_` y `-`), con un `?query` simple opcional.
// Sin `%`, `\`, `.`, `:`, `#`, `//`, espacios ni caracteres de control: no cabe `..`, ni `%2f`, ni un esquema, ni un host.
const SAFE = /^\/admin(?:\/[A-Za-z0-9_-]+)*\/?(?:\?[A-Za-z0-9_=&-]*)?$/;

/** La ruta si es una ruta interna segura del panel; si no, null. */
export function safeAdminPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_LEN) return null;
  return SAFE.test(value) ? value : null;
}

/** Ruta + query de una URL, validada. */
export const safePathOf = (url: URL): string | null => safeAdminPath(url.pathname + url.search);

/** Página de origen de un pedido (cabecera Referer), solo si es del mismo sitio y una ruta válida del panel. */
export function refererPath(request: Request, url: URL): string | null {
  const ref = request.headers.get('referer');
  if (!ref) return null;
  try {
    const r = new URL(ref);
    return r.origin === url.origin ? safePathOf(r) : null;
  } catch {
    return null;
  }
}

/** Link al login que vuelve a `desde` (si es válida); si no, el login a secas. */
export const loginHref = (desde: string | null | undefined): string => {
  const ok = safeAdminPath(desde);
  return ok ? `${LOGIN_PATH}?desde=${encodeURIComponent(ok)}` : LOGIN_PATH;
};

/** Cookie corta que lleva el destino durante la ida y vuelta a Google. */
export const desdeCookieName = (url: URL): string => (isLoopbackHttp(url) ? 'desde' : '__Host-desde');

/** A dónde ir tras un login exitoso: la ruta guardada si es válida, y si no el Inicio. */
export const afterLoginPath = (stored: unknown): string => safeAdminPath(stored) ?? '/admin';
