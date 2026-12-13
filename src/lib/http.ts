// Respuestas HTTP sencillas para el panel (JSON y páginas de error mínimas).

const NO_STORE = 'no-store';

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': NO_STORE, ...headers },
  });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Página de error autocontenida (sin layout, sin JS), accesible, noindex y sin caché. */
export function errorPage(status: number, title: string, text: string, link?: { href: string; label: string }): Response {
  const a = link ? `<p><a href="${esc(link.href)}">${esc(link.label)}</a></p>` : '';
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{margin:0;background:#f6f0dc;color:#33402b;font:1.0625rem/1.6 system-ui,sans-serif}main{max-width:32rem;margin:0 auto;padding:4rem 1rem}h1{color:#2f4a22;font-weight:400;line-height:1.15}a{color:#2a6f28;font-weight:700}a:focus-visible{outline:3px solid #b93c52;outline-offset:3px}</style></head>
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
