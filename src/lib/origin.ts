// CSRF: verificación estricta de Origin en todo método que no sea GET ni HEAD.
// Sin cabecera Origin (o con "null") se rechaza: los navegadores la envían en todo POST.

export const SAFE_METHODS = ['GET', 'HEAD'];

export function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.includes(method.toUpperCase());
}

/** true si el método es seguro, o si Origin coincide exactamente con el origen de la request. */
export function isSameOrigin(request: Request, url: URL): boolean {
  if (isSafeMethod(request.method)) return true;
  const origin = request.headers.get('origin');
  return origin !== null && origin === url.origin;
}
