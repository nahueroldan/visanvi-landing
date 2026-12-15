import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEvent } from '../src/lib/events-repo';
import { guard, type GuardContext } from '../src/lib/guard';
import { createSession } from '../src/lib/session';
import { editList, saveText } from '../src/lib/texts-repo';
import { panelCsp } from '../src/lib/security-headers';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import HomePage from '../src/components/HomePage.astro';
import Preview from '../src/pages/admin/vista-previa.astro';
import { siteSchema } from '../src/lib/schemas';
import es from '../src/content/site/es.json';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE site_texts, events, media, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false`);
  vi.unstubAllEnvs();
});

const ORIGIN = 'https://visanvi.example';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };
const render = async (locals: object = { user }) => {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const res = await c.renderToResponse(Preview as never, { request: new Request(`${ORIGIN}/admin/vista-previa`), locals });
  return { res, html: await res.text() };
};
const nextYear = `${new Date().getFullYear() + 1}-06-15`;
const ev = (over: Record<string, unknown> = {}) => ({ type: 'taller' as const, title: 'Taller de kokedamas', date: nextYear, start_time: '10:00', end_time: null, place: 'Casa', description: null, reserve_url: null, whatsapp_message: null, status: 'draft' as const, ...over });
const addMedia = (id: string, status: string, alt = 'Maceta pintada con flores') =>
  t.db.query(`INSERT INTO media (id, type, category, src, alt_es, status, width, height) VALUES ($1, 'image', 'macetas', 'https://teststore.public.blob.vercel-storage.com/' || $1 || '.webp', $2, $3, 800, 600)`, [id, alt, status]);

describe('/admin/vista-previa: contenido', () => {
  it('sin sesión redirige al login y no renderiza nada', async () => {
    const { res, html } = await render({});
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/api/auth/login');
    expect(html).not.toContain('Visanví');
  });

  it('sin base configurada es una página de error amigable, sin caché ni indexación', async () => {
    h.db = null;
    try {
      const { res, html } = await render();
      expect(res.status).toBe(503);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(html).toContain('El panel todavía no está listo');
      expect(html).toContain('Avisale a quien te armó la página');
    } finally { h.db = t.db; }
  });

  it('muestra los textos que todavía no se ven con la etiqueta de la sección y el banner con volver y publicar', async () => {
    await saveText(t.db, A, 'what.heading', 'Hecho con mucho amor');
    await t.pg.exec(`UPDATE site_state SET dirty = true`);
    const { res, html } = await render();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(html).toContain('Hecho con mucho amor');
    expect(html).not.toContain('Todo hecho con cariño');
    expect(html).toContain('Hay textos que todavía no se ven en la página en esta parte');
    expect(html).toContain('Estás viendo cómo queda. Todavía no se ve en la página.');
    expect(html).toMatch(/<a href="\/admin"[^>]*>← Volver a Inicio<\/a>/);
    expect(html).toMatch(/<a href="\/admin\/publicar\?desde=inicio" class="btn btn-primary pv-publish" data-publish-open[^>]*>Publicar<span/);
    expect(html.match(/<dialog/g)).toHaveLength(1); // la publicación pasa por el modal de confirmación
    expect(html).toContain('Así lo ven tus clientas');
  });

  it('sin cambios pendientes no ofrece publicar y no marca nada como pendiente', async () => {
    const { html } = await render();
    expect(html).toContain('No hay nada para publicar');
    expect(html).not.toContain('action="/api/admin/publish"');
    expect(html).not.toContain('Todavía no se ve');
  });

  it('lo no tocado vuelve al original: un reset pendiente se ve como original', async () => {
    await t.db.query(`INSERT INTO site_texts (key, published, draft, has_draft, updated_by) VALUES ('contact.heading', to_jsonb('Publicado viejo'::text), NULL, true, 'x')`);
    const { html } = await render();
    expect(html).toContain(es.contact.heading);
    expect(html).not.toContain('Publicado viejo');
  });

  it('eventos y galería: borradores y publicados, con la etiqueta solo en los no publicados', async () => {
    await createEvent(t.db, A, ev({ title: 'Taller en borrador', status: 'draft' }));
    await createEvent(t.db, A, ev({ title: 'Taller ya publicado', status: 'published' }));
    await createEvent(t.db, A, ev({ title: 'Papelera', status: 'published' }));
    await t.pg.exec(`UPDATE events SET status = 'deleted' WHERE title = 'Papelera'`);
    await addMedia('foto-borrador', 'draft');
    await addMedia('foto-publicada', 'published', 'Maceta ya publicada ok');
    const { html } = await render();
    expect(html).toContain('Taller en borrador');
    expect(html).toContain('Taller ya publicado');
    expect(html.replace(/<dialog[\s\S]*?<\/dialog>/, '')).not.toContain('Papelera'); // el modal de publicar sí lista lo que se sacó
    const page = html.replace(/<dialog[\s\S]*?<\/dialog>/, '');
    // El borrador sale dos veces (destacado de la portada y lista) y la foto una; el publicado ninguna
    expect(html.match(/chip pv-draft/g)).toHaveLength(3);
    const draftCard = page.slice(page.indexOf('Taller en borrador') - 900, page.indexOf('Taller en borrador'));
    expect(draftCard).toContain('pv-draft');
    const pubIdx = page.indexOf('Taller ya publicado');
    expect(page.slice(pubIdx - 900, pubIdx)).not.toContain('pv-draft');
    expect(html).toContain('foto-borrador.webp');
    expect(html).toContain('foto-publicada.webp');
  });

  it('todo contenido se escapa: ni el título de un evento ni textos forzados en la base inyectan HTML', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    await createEvent(t.db, A, ev({ title: evil, description: '<script>alert(2)</script>', place: '"><svg onload=1>' }));
    await addMedia('foto-x', 'draft', '"><img src=x onerror=alert(3)>');
    // Saltando la validación del panel (escritura directa): el overlay igual lo descarta
    await t.db.query(`INSERT INTO site_texts (key, draft, has_draft, updated_by) VALUES ('hero.subtitle', to_jsonb($1::text), true, 'x'), ('faq.items', $2::jsonb, true, 'x')`, [evil, JSON.stringify([{ id: 'o1', q: evil, a: '<b>x</b>', hidden: false, mock: false }])]);
    const { html: raw } = await render();
    // Dentro de un atributo entre comillas un `<` es inofensivo (las comillas sí se escapan): se revisa el marcado fuera de los atributos
    const html = raw.replace(/="[^"]*"/g, '=""');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<svg onload');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(raw).toContain('&quot;&gt;&lt;svg onload=1&gt;');
    expect(html).toContain(es.hero.subtitle);
  });

  it('testimonios y preguntas nuevos aparecen; los ocultos no; en producción no salen los ejemplos ni las respuestas pendientes', async () => {
    await editList(t.db, A, 'clients', { op: 'add', fields: { quote: 'Me encantó mi maceta', name: 'Lucía', detail: 'Macetas' } });
    await editList(t.db, A, 'clients', { op: 'hide', id: 'o1', hidden: true });
    let { html } = await render();
    expect(html).toContain('Me encantó mi maceta');
    expect(html).not.toContain(es.clients.items[0]!.quote);
    expect(html).toContain(es.clients.items[1]!.quote); // ejemplo visible fuera de producción
    expect(html).toContain('Hay textos que todavía no se ven en la página en esta parte');
    vi.stubEnv('VERCEL_ENV', 'production');
    html = (await render()).html;
    expect(html).toContain('Me encantó mi maceta');
    expect(html).not.toContain(es.clients.items[1]!.quote);
    expect(html).not.toContain('[Editar]');
  });

  it('sin testimonios visibles se oculta la sección y su enlace del menú', async () => {
    for (const id of ['o1', 'o2', 'o3']) await editList(t.db, A, 'clients', { op: 'hide', id, hidden: true });
    const { html } = await render();
    expect(html).not.toContain('id="clientes"');
    expect(html).not.toContain('href="#clientes"');
  });
});

describe('/admin/vista-previa: respeta la CSP del panel', () => {
  it('sin scripts ni estilos inline, sin atributos style, sin JSON-LD ni canonical, noindex', async () => {
    await createEvent(t.db, A, ev({ status: 'published' }));
    await addMedia('f1', 'published');
    const { html } = await render();
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/<style[\s>]/);
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) expect(s, s).toMatch(/\ssrc="\/(admin|admin-preview|admin-publish)\.js"/); // solo archivos propios
    expect(scripts.some((s) => s.includes('/admin-preview.js'))).toBe(true);
    expect(html).not.toContain('application/ld+json');
    expect(html).not.toMatch(/rel="canonical"/);
    expect(html).toContain('<meta name="robots" content="noindex"');
    expect(html).not.toMatch(/\son[a-z]+=/i); // ningún manejador inline (onclick...)
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/<script[^>]*>[^<]+<\/script>/); // ninguno con cuerpo
    // El retraso de las animaciones viaja en data-i (lo resuelve preview.css), no en style
    expect(html).toMatch(/data-i="0"/);
    // Los recursos son del propio sitio o del store de Blob que autoriza la CSP
    for (const m of html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)) {
      expect(m[1], m[1]).toMatch(/^https:\/\/(teststore\.public\.blob\.vercel-storage\.com|wa\.me|www\.instagram\.com)\//);
    }
  });

  it('la plantilla pública (sin preview) sigue igual: JSON-LD, style inline, sin etiquetas del panel', async () => {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const site = siteSchema.parse(es);
    const html = await c.renderToString(HomePage as never, { props: { site, events: [], gallery: [], testimonials: site.clients.items, faq: site.faq.items }, request: new Request(`${ORIGIN}/es/`) });
    expect(html).toContain('application/ld+json');
    expect(html).toContain('style="--i:0"');
    expect(html).toContain('<link rel="canonical"');
    for (const s of ['pv-', 'data-i=', 'Todavía no se ve', 'admin-preview', 'noindex']) expect(html, s).not.toContain(s);
  });
});

describe('/admin/vista-previa: acceso y cabeceras (guard)', () => {
  const run = async (o: { token?: string; db?: typeof t.db | null } = {}) => {
    const url = new URL(`${ORIGIN}/admin/vista-previa`);
    const jar = fakeJar(o.token ? { '__Host-session': o.token } : {});
    const ctx: GuardContext = { request: new Request(url), url, routePattern: '/admin/vista-previa', cookies: jar.jar, locals: {} };
    const next = vi.fn(async () => new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
    const response = await guard(ctx, { db: o.db === undefined ? t.db : o.db, env: { ADMIN_EMAILS: A } }, next);
    return { response, next };
  };

  it('sin sesión: 302 al login, nunca llega a la página, no se cachea', async () => {
    const { response, next } = await run();
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/api/auth/login?desde=%2Fadmin%2Fvista-previa'); // vuelve a la misma pantalla
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(next).not.toHaveBeenCalled();
    expect((await run({ db: null })).response.status).toBe(302);
  });

  it('con una sesión de alguien que no está en la lista: también redirige', async () => {
    const s = await createSession(t.db, 'intrusa@example.com', new Date());
    const { response, next } = await run({ token: s.token });
    expect(response.status).toBe(302);
    expect(next).not.toHaveBeenCalled();
  });

  it('con sesión válida: la respuesta lleva no-store, noindex y la CSP ESTRICTA del panel (sin unsafe-inline ni hashes extra)', async () => {
    const s = await createSession(t.db, A, new Date());
    const { response, next } = await run({ token: s.token });
    expect(next).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    const csp = response.headers.get('Content-Security-Policy')!;
    expect(csp).toBe(panelCsp());
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-hashes');
    expect(csp).not.toMatch(/style-src-attr|script-src-elem/);
  });

  it('rutas con rastros de evasión bajo /admin/vista-previa son 400', async () => {
    const s = await createSession(t.db, A, new Date());
    for (const p of ['/admin/vista-previa%2f..', '/admin/vista-previa%25']) {
      const url = new URL(ORIGIN + p);
      const ctx: GuardContext = { request: new Request(url), url, routePattern: '/admin/vista-previa', cookies: fakeJar({ '__Host-session': s.token }).jar, locals: {} };
      const next = vi.fn(async () => new Response('x'));
      expect((await guard(ctx, { db: t.db, env: { ADMIN_EMAILS: A } }, next)).status, p).toBe(400);
      expect(next).not.toHaveBeenCalled();
    }
  });
});
