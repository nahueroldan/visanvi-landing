// Respuestas HTTP sencillas para el panel (JSON y páginas de error mínimas).
import { helpHtml } from './admin-help';
import { serverEnv } from './server-env';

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
  'body{margin:0;background:#f6f0dc;color:#33402b;font:1.25rem/1.6 system-ui,sans-serif}main{max-width:32rem;margin:0 auto;padding:2rem 1rem 4rem}h1{color:#2f4a22;font-weight:800;font-size:1.875rem;line-height:1.2;overflow-wrap:anywhere}p{overflow-wrap:anywhere}.btn,.help{display:flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:56px;margin-top:1rem;padding:0.5rem 1.25rem;border-radius:9999px;font-weight:800;line-height:1.25;text-align:center;text-decoration:none}.btn{background:#7a3f0e;color:#fff}.help{border:2px solid #2f4a22;color:#2f4a22}a:focus-visible{outline:3px solid #b93c52;outline-offset:3px}';

/** Página de error autocontenida (sin layout, sin JS), accesible, noindex y sin caché. Lleva el botón de ayuda por WhatsApp. */
export function errorPage(status: number, title: string, text: string, link?: { href: string; label: string }): Response {
  const a = link ? `<p><a class="btn" href="${esc(link.href)}">${esc(link.label)}</a></p>` : '';
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>${ERROR_PAGE_CSS}</style></head>
<body><main id="main"><h1>${esc(title)}</h1><p>${esc(text)}</p>${a}${helpHtml(serverEnv(), title)}</main></body></html>`;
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

const BACK = { href: '/admin', label: '← Volver al inicio' };
const PROBLEMS: Record<number, { error: string; title: string; text: string; link: { href: string; label: string } }> = {
  400: { error: 'bad_request', title: 'Algo no salió bien', text: 'No pudimos procesar el pedido. No pasa nada, no se perdió nada. Volvé al inicio y probá de nuevo.', link: BACK },
  401: { error: 'unauthorized', title: 'Tu sesión se cerró', text: 'Lo que escribiste no se guardó: copialo antes de entrar de nuevo.', link: { href: '/api/auth/login', label: 'Entrar de nuevo' } },
  403: { error: 'forbidden', title: 'No pudimos verificar el pedido', text: 'El pedido no vino desde el panel. No pasa nada, no se perdió nada. Abrí el panel desde su dirección de siempre y probá de nuevo.', link: BACK },
  404: { error: 'not_found', title: 'No encontramos eso', text: 'Puede que ya no exista o que lo hayas sacado de la página. No pasa nada, no se perdió nada.', link: { href: '/admin/eventos', label: '← Volver a Talleres y ferias' } },
  429: { error: 'rate_limited', title: 'Fue muy rápido', text: 'Esperá un minuto y probá de nuevo. No pasa nada, no se perdió nada.', link: BACK },
  500: { error: 'server_error', title: 'No pudimos guardar', text: 'Hubo un problema de nuestro lado. No pasa nada, no se perdió nada de la página: probá de nuevo en unos minutos.', link: BACK },
  503: { error: 'not_configured', title: 'El panel todavía no está listo', text: 'Falta terminar una configuración. Avisale a quien te armó la página.', link: BACK },
};

/** Error para el cliente: página amigable con link de vuelta si es un navegador, JSON si no. */
export function problem(request: Request, status: number, headers: Record<string, string> = {}, link?: { href: string; label: string }): Response {
  const p = PROBLEMS[status] ?? PROBLEMS[500]!;
  // Con la sesión vencida el cliente (el editor en línea) necesita un texto amable y a dónde ir para entrar de nuevo
  if (!wantsHtml(request)) return json(status, status === 401 ? { error: p.error, message: 'Tu sesión se cerró. Entrá de nuevo para seguir.', login: link?.href ?? '/api/auth/login' } : { error: p.error }, headers);
  return withHeaders(errorPage(status, p.title, p.text, link ?? p.link), headers);
}
