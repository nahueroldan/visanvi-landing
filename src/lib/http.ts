// Respuestas HTTP sencillas para el panel (JSON y páginas de error mínimas).

const NO_STORE = 'no-store';

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': NO_STORE, ...headers },
  });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** CSS de la página de error. Es una constante: la CSP del panel autoriza este estilo por su hash (ver security-headers.ts). */
export const ERROR_PAGE_CSS =
  'body{margin:0;background:#f6f0dc;color:#33402b;font:1.0625rem/1.6 system-ui,sans-serif}main{max-width:32rem;margin:0 auto;padding:4rem 1rem}h1{color:#2f4a22;font-weight:400;line-height:1.15}a{color:#2a6f28;font-weight:700}a:focus-visible{outline:3px solid #b93c52;outline-offset:3px}';

/** Página de error autocontenida (sin layout, sin JS), accesible, noindex y sin caché. */
export function errorPage(status: number, title: string, text: string, link?: { href: string; label: string }): Response {
  const a = link ? `<p><a href="${esc(link.href)}">${esc(link.label)}</a></p>` : '';
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>${ERROR_PAGE_CSS}</style></head>
<body><main id="main"><h1>${esc(title)}</h1><p>${esc(text)}</p>${a}</main></body></html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': NO_STORE, 'X-Robots-Tag': 'noindex' } });
}

/** Agrega cabeceras. Si la respuesta es inmutable (Response.redirect) la copia. */
export function withHeaders(res: Response, headers: Record<string, string>): Response {
  try {
    for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
    return res;
  } catch {
    const copy = new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
    for (const [k, v] of Object.entries(headers)) copy.headers.set(k, v);
    return copy;
  }
}

/** Un navegador (formulario o navegación) pide HTML; un cliente que pide JSON o no declara nada recibe JSON. */
export function wantsHtml(request: Request): boolean {
  const accept = request.headers.get('accept') ?? '';
  return accept.includes('text/html') && !accept.includes('application/json');
}

const BACK = { href: '/admin', label: 'Volver al panel' };
const PROBLEMS: Record<number, { error: string; title: string; text: string; link: { href: string; label: string } }> = {
  400: { error: 'bad_request', title: 'No pudimos procesar el pedido', text: 'Algo del formulario no es válido. Volvé al panel y probá de nuevo.', link: BACK },
  401: { error: 'unauthorized', title: 'Tu sesión venció, volvé a entrar', text: 'Este cambio no se aplicó. Entrá de nuevo y repetilo.', link: { href: '/api/auth/login', label: 'Volver a entrar' } },
  403: { error: 'forbidden', title: 'No pudimos verificar el pedido', text: 'El pedido no vino desde el panel. Abrí el panel desde su dirección y probá de nuevo.', link: BACK },
  404: { error: 'not_found', title: 'No encontramos eso', text: 'Puede que ya no exista o que esté en la papelera.', link: { href: '/admin/eventos', label: 'Volver a eventos' } },
  429: { error: 'rate_limited', title: 'Demasiados intentos', text: 'Esperá un minuto y probá de nuevo.', link: BACK },
  500: { error: 'server_error', title: 'No pudimos guardar', text: 'Hubo un problema de nuestro lado. No se perdió nada del sitio: probá de nuevo en unos minutos.', link: BACK },
  503: { error: 'not_configured', title: 'El panel no está configurado', text: 'Falta configurar la base de datos. Avisale al desarrollador.', link: BACK },
};

/** Error para el cliente: página amigable con link de vuelta si es un navegador, JSON si no. */
export function problem(request: Request, status: number, headers: Record<string, string> = {}, link?: { href: string; label: string }): Response {
  const p = PROBLEMS[status] ?? PROBLEMS[500]!;
  if (!wantsHtml(request)) return json(status, { error: p.error }, headers);
  return withHeaders(errorPage(status, p.title, p.text, link ?? p.link), headers);
}
