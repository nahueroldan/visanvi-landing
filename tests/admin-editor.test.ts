// Editor en línea por sección (tanda 2C): la sección dibujada con los componentes del sitio, editable en su lugar, y el guardado
// de varios textos a la vez (todo o nada). El comportamiento del script en un navegador real se probó aparte (docs/admin-design.md).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { existsSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultText, fieldsOf, getField, SECTIONS, TEXT_FIELDS } from '../src/lib/editable-texts';
import { guard, type GuardContext } from '../src/lib/guard';
import { createSession } from '../src/lib/session';
import { loadTexts, saveSection, saveText } from '../src/lib/texts-repo';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import HomePage from '../src/components/HomePage.astro';
import HomeSections from '../src/components/HomeSections.astro';
import Preview from '../src/pages/admin/vista-previa.astro';
import SectionPage from '../src/pages/admin/textos/[seccion].astro';
import TextsHome from '../src/pages/admin/textos/index.astro';
import { POST as textos } from '../src/pages/api/admin/textos/index';
import es from '../src/content/site/es.json';
import { checkPanelBuild, PANEL_COMPONENTS } from '../scripts/panel-csp-check.mjs';
import { siteSchema } from '../src/lib/schemas';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec(`TRUNCATE site_texts, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false, last_change_at = NULL, last_publish_at = NULL`); });

const ORIGIN = 'https://visanvi.example';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const EDITABLE = SECTIONS; // el editor en línea es el único camino para textos sueltos, también en Clientes y Preguntas (que además tienen su lista)
const tok = () => 'tok' + Math.random().toString(36).slice(2).padEnd(22, 'x');
const revOf = async (k: string) => (await loadTexts(t.db)).get(k)?.rev ?? 0;
const stageOf = (html: string) => /<div class="adm-ed-stage"[\s\S]*?(?=<div class="adm-ed-bar")/.exec(html)![0];

async function page(component: unknown, path: string, params: Record<string, string> = {}, cookie?: string) {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const headers: Record<string, string> = cookie ? { cookie } : {};
  const res = await c.renderToResponse(component as never, { request: new Request(`${ORIGIN}${path}`, { headers }), locals: { user }, params } as never);
  return { res, html: await res.text() };
}
async function post(form: Record<string, string>, o: { origin?: string | null; user?: boolean } = {}) {
  const url = new URL(`${ORIGIN}/api/admin/textos`);
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
  const jar = fakeJar();
  const res = await textos({ request: new Request(url, { method: 'POST', headers, body: new URLSearchParams(form).toString() }), url, params: {}, locals: o.user === false ? {} : { user }, cookies: jar.jar } as never);
  return { res, jar };
}
async function form(id: string, values: Record<string, string>, token = tok()) {
  const out: Record<string, string> = { modo: 'guardar-seccion', seccion: id, form_token: token };
  for (const [k, v] of Object.entries(values)) { out[`v.${k}`] = v; out[`rev.${k}`] = String(await revOf(k)); }
  return out;
}

describe('la pantalla de una sección es el editor en línea', () => {
  it('cada sección de textos sueltos dibuja la parte con todas sus claves editables y ninguna fuera de la lista blanca', async () => {
    for (const s of EDITABLE) {
      const { res, html } = await page(SectionPage, `/admin/textos/${s.id}`, { seccion: s.id });
      expect(res.status, s.id).toBe(200);
      expect(html, s.id).toContain('data-editor');
      const stage = stageOf(html);
      expect(stage, s.id).toMatch(/^<div class="adm-ed-stage" data-ed-stage inert>/); // sin JS no se toca; el script lo habilita
      const keys = new Set([...stage.matchAll(/data-live-key="([^"]+)"/g)].map((m) => m[1]!));
      for (const f of fieldsOf(s.id)) {
        if (f.key === 'hero.highlight') continue; // se cambia dentro del título
        expect(keys.has(f.key), `${s.id}: ${f.key} dibujado`).toBe(true);
      }
      for (const k of keys) { expect(getField(k), `${s.id}: ${k}`).not.toBeNull(); expect(getField(k)!.section, k).toBe(s.id); }
      // los datos de cada texto viajan en atributos: nombre amigable, largo máximo, versión y valor guardado
      for (const f of fieldsOf(s.id)) {
        const m = new RegExp(`<div hidden data-ed-field data-key="${f.key.replaceAll('.', '\\.')}" data-label="([^"]+)" data-kind="${f.kind}" data-max="${f.max}" data-rev="0" data-base="([^"]*)"`).exec(html);
        expect(m, `${s.id}: ${f.key} datos`).not.toBeNull();
      }
      // la barra de abajo existe y está oculta hasta que corre el script; no hay botón Guardar ni formulario de guardado
      expect(html, s.id).toMatch(/<div class="adm-ed-bar" data-ed-bar hidden role="region" aria-label="Lo que cambiás">/);
      expect(html, s.id).toContain('data-ed-undo disabled>Deshacer el último cambio</button>');
      expect(html, s.id).toContain('Lo que cambiás queda guardado solo. Tus clientas lo ven cuando tocás Publicar.');
      for (const w of ['data-ed-save', 'name="modo" value="guardar-seccion"', 'Guardar los cambios', 'adm-ed-ask']) expect(html, `${s.id}: ${w}`).not.toContain(w);
      const editorHtml = html.slice(html.indexOf('data-editor'), html.indexOf('adm-ed-pad')); // las listas de Clientes y Preguntas siguen con su Guardar por ítem, fuera del editor
      expect(editorHtml, s.id).not.toMatch(/>Guardar</);
      expect(html, s.id).toContain('<script src="/admin-editor.js" defer>');
    }
  });

  it('la lista blanca completa está cubierta: todos los textos de las secciones sueltas aparecen en algún editor', async () => {
    const seen = new Set<string>();
    for (const s of EDITABLE) for (const m of (await page(SectionPage, `/admin/textos/${s.id}`, { seccion: s.id })).html.matchAll(/data-ed-field data-key="([^"]+)"/g)) seen.add(m[1]!);
    const expected = TEXT_FIELDS.filter((f) => EDITABLE.some((s) => s.id === f.section)).map((f) => f.key);
    expect([...seen].sort()).toEqual(expected.sort());
  });

  it('clientes y preguntas: el editor cambia sus títulos y la lista sigue con su pantalla propia, debajo', async () => {
    for (const [id, list] of [['clientes', 'Mensajes de clientes'], ['preguntas', 'Preguntas y respuestas']] as const) {
      const { html } = await page(SectionPage, `/admin/textos/${id}`, { seccion: id });
      expect(html, id).toContain('data-editor');
      expect(html, id).toContain('admin-editor.js');
      expect(html.indexOf('data-editor'), id).toBeLessThan(html.indexOf(`>${list}</h2>`));
      expect(html, id).toContain('action="/api/admin/textos/items"');
    }
  });

  it('no queda ninguna opción de formulario para textos sueltos: ni botón, ni pantallas por texto, ni lista de "Cambiar este texto"', async () => {
    for (const s of SECTIONS) {
      const { html } = await page(SectionPage, `/admin/textos/${s.id}`, { seccion: s.id });
      for (const w of ['Editar con formulario', 'Cambiar este texto', 'Elegí qué texto querés cambiar', `/admin/textos/${s.id}/`]) expect(html, `${s.id}: ${w}`).not.toContain(w);
      expect(html, s.id).not.toMatch(/Texto \d+ de \d+/);
    }
    for (const f of ['src/components/TextFieldCard.astro', 'src/components/LivePreviewCard.astro', 'public/admin-live.js']) expect(existsSync(new URL(`../${f}`, import.meta.url)), f).toBe(false);
  });

  it('sin JavaScript: la sección se ve (solo lectura) y un aviso corto dice que hace falta JavaScript', async () => {
    const { html } = await page(SectionPage, '/admin/textos/portada', { seccion: 'portada' });
    expect(html).toContain('<noscript><p class="adm-note adm-note--warn" role="alert">Para cambiar textos necesitás tener activado JavaScript.</p></noscript>');
    expect(stageOf(html)).toMatch(/^<div class="adm-ed-stage" data-ed-stage inert>/);
    expect(read('public/admin-editor.js')).not.toContain('data-ed-nojs');
  });

  it('el sitio público no lleva marcas del editor ni de la edición en vivo', async () => {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const html = await c.renderToString(HomePage as never, { props: { site: es, events: [], gallery: [], testimonials: es.clients.items, faq: es.faq.items } });
    for (const w of ['data-live', 'data-ed', 'adm-ed', 'admin-editor', 'Tocá para cambiar']) expect(html, w).not.toContain(w);
  });

  it('con un guardado rechazado vuelve el editor con el error de cada texto y lo escrito conservado', async () => {
    const r = await post(await form('portada', { 'hero.eyebrow': 'x'.repeat(80), 'hero.cta': 'Hola' }));
    expect(r.res.headers.get('Location')).toBe('/admin/textos/portada');
    const cookie = `${r.jar.sets[0]!.name}=${r.jar.sets[0]!.value}`;
    const { res, html } = await page(SectionPage, '/admin/textos/portada', { seccion: 'portada' }, cookie);
    expect(res.status).toBe(422);
    expect(html).toContain('No guardamos nada: revisá estos textos');
    expect(html).toMatch(/data-key="hero\.eyebrow"[^>]*data-value="x{80}"[^>]*data-error="Se pasó por 20 letras/);
    expect(html).toMatch(/data-key="hero\.cta"[^>]*data-value="Hola"/); // lo válido tampoco se pierde en pantalla
  });
});

describe('guardar varios textos a la vez (todo o nada)', () => {
  it('guarda todos los válidos juntos: borrador, auditoría por texto, dirty y rev + 1', async () => {
    const r = await saveSection(t.db, A, [
      { key: 'hero.subtitle', value: '  Un subtítulo nuevo ', rev: 0 },
      { key: 'hero.cta', value: 'Escribinos', rev: 0 },
    ], tok());
    expect(r).toEqual({ ok: true, saved: ['hero.subtitle', 'hero.cta'] });
    const rows = await loadTexts(t.db);
    expect(rows.get('hero.subtitle')).toMatchObject({ published: null, draft: 'Un subtítulo nuevo', has_draft: true, rev: 1 });
    expect(rows.get('hero.cta')).toMatchObject({ draft: 'Escribinos', rev: 1 });
    expect((await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty).toBe(true);
    const audit = await t.db.query<{ entity_id: string; action: string; detail: { from: string; to: string } }>('SELECT entity_id, action, detail FROM audit_log ORDER BY entity_id');
    expect(audit.map((a) => [a.entity_id, a.action, a.detail.to])).toEqual([['hero.cta', 'text_update', 'Escribinos'], ['hero.subtitle', 'text_update', 'Un subtítulo nuevo']]);
    expect(audit[0]!.detail.from).toBe(defaultText('hero.cta'));
  });

  it('si uno es inválido no se guarda NINGUNO y se devuelve el error de ese texto', async () => {
    const r = await saveSection(t.db, A, [{ key: 'hero.subtitle', value: 'Está bien', rev: 0 }, { key: 'hero.cta', value: '<b>x</b>', rev: 0 }, { key: 'hero.eyebrow', value: 'x'.repeat(61), rev: 0 }], tok());
    expect(r).toMatchObject({ ok: false, reason: 'invalid', errors: { 'hero.cta': expect.stringContaining('solo texto'), 'hero.eyebrow': expect.stringContaining('Se pasó') } });
    expect((r as { errors: object }).errors).not.toHaveProperty('hero.subtitle');
    expect(await t.db.query('SELECT 1 FROM site_texts')).toEqual([]);
    expect(await t.db.query('SELECT 1 FROM audit_log')).toEqual([]);
    expect((await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty).toBe(false);
    expect(await t.db.query('SELECT 1 FROM form_tokens')).toEqual([]); // el token no se gastó: se puede corregir y reintentar
  });

  it('claves fuera de la lista blanca se rechazan sin escribir nada', async () => {
    const r = await saveSection(t.db, A, [{ key: 'hero.cta', value: 'Hola', rev: 0 }, { key: 'brand.name', value: 'Otro', rev: 0 }], tok());
    expect(r).toMatchObject({ ok: false, errors: { 'brand.name': expect.any(String) } });
    expect(await t.db.query('SELECT 1 FROM site_texts')).toEqual([]);
  });

  it('versión vieja (otra persona cambió ese texto): conflicto, no se guarda ninguno y el token se puede reusar', async () => {
    await saveText(t.db, 'otra@example.com', 'hero.cta', 'Otra persona');
    const token = tok();
    const r = await saveSection(t.db, A, [{ key: 'hero.subtitle', value: 'Mi cambio', rev: 0 }, { key: 'hero.cta', value: 'Mi botón', rev: 0 }], token);
    expect(r).toMatchObject({ ok: false, reason: 'conflict', errors: { 'hero.cta': expect.stringContaining('Otra persona cambió') } });
    expect((await loadTexts(t.db)).has('hero.subtitle')).toBe(false);
    const again = await saveSection(t.db, A, [{ key: 'hero.subtitle', value: 'Mi cambio', rev: 0 }, { key: 'hero.cta', value: 'Mi botón', rev: 1 }], token);
    expect(again).toMatchObject({ ok: true });
  });

  it('carrera real: la versión cambia entre la lectura y la escritura, la sentencia no escribe y libera el token', async () => {
    const token = tok();
    const real = t.db.query.bind(t.db);
    let first = true;
    const racing = { ...t.db, query: async (sql: string, params?: unknown[]) => {
      if (first && /INSERT INTO form_tokens/.test(sql)) { first = false; await saveText(t.db, 'otra@example.com', 'hero.cta', 'Se coló'); }
      return real(sql, params as never);
    } } as typeof t.db;
    const r = await saveSection(racing, A, [{ key: 'hero.subtitle', value: 'Mi cambio', rev: 0 }, { key: 'hero.cta', value: 'Mi botón', rev: 0 }], token);
    expect(r).toMatchObject({ ok: false, reason: 'conflict' });
    expect((await loadTexts(t.db)).has('hero.subtitle')).toBe(false);
    expect(await t.db.query('SELECT 1 FROM form_tokens')).toEqual([]);
  });

  it('el par título / palabra en verde: juntos, la palabra tiene que estar en el título y la versión de los dos cuenta', async () => {
    const bad = await saveSection(t.db, A, [{ key: 'hero.title', value: 'Plantas con alma', rev: 0 }, { key: 'hero.highlight', value: 'inventada', rev: 0 }, { key: 'hero.cta', value: 'Hola', rev: 0 }], tok());
    expect(bad).toMatchObject({ ok: false, errors: { 'hero.highlight': expect.stringContaining('escrita igual dentro del título') } });
    expect(await t.db.query('SELECT 1 FROM site_texts')).toEqual([]); // ni siquiera el botón válido
    const good = await saveSection(t.db, A, [{ key: 'hero.title', value: 'Plantas con alma', rev: 0 }, { key: 'hero.highlight', value: 'con alma', rev: 0 }], tok());
    expect(good).toMatchObject({ ok: true });
    const rows = await loadTexts(t.db);
    expect([rows.get('hero.title')!.draft, rows.get('hero.highlight')!.draft]).toEqual(['Plantas con alma', 'con alma']);
    // solo la palabra: se valida contra el título guardado, y si el título cambió entre tanto (rev) es conflicto
    await saveText(t.db, 'otra@example.com', 'hero.title', 'Plantas con alma y color');
    const stale = await saveSection(t.db, A, [{ key: 'hero.highlight', value: 'alma', rev: 1 }, { key: 'hero.title', value: 'Plantas con alma', rev: 1 }], tok());
    expect(stale).toMatchObject({ ok: false, reason: 'conflict' });
  });

  it('mismo token dos veces: se guarda una sola vez y el segundo envío es "duplicate"', async () => {
    const token = tok();
    const first = await saveSection(t.db, A, [{ key: 'hero.cta', value: 'Uno', rev: 0 }], token);
    expect(first).toMatchObject({ ok: true });
    const second = await saveSection(t.db, A, [{ key: 'hero.cta', value: 'Dos', rev: 1 }], token);
    expect(second).toEqual({ ok: false, reason: 'duplicate' });
    expect((await loadTexts(t.db)).get('hero.cta')!.draft).toBe('Uno');
  });

  it('sin cambios reales no escribe, no audita y no marca dirty', async () => {
    const r = await saveSection(t.db, A, [{ key: 'hero.cta', value: defaultText('hero.cta'), rev: 0 }], tok());
    expect(r).toEqual({ ok: true, saved: [] });
    expect(await t.db.query('SELECT 1 FROM audit_log')).toEqual([]);
    expect((await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty).toBe(false);
  });
});

describe('POST /api/admin/textos con modo guardar-seccion', () => {
  it('guarda y vuelve a la misma sección con el aviso', async () => {
    const { res } = await post(await form('portada', { 'hero.subtitle': 'Desde el editor', 'hero.cta': 'Escribinos' }));
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/textos/portada?ok=seccion');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect((await loadTexts(t.db)).get('hero.subtitle')!.draft).toBe('Desde el editor');
  });

  it('error: no guarda nada, deja los errores y lo escrito en la cookie de un solo uso y vuelve al editor', async () => {
    const { res, jar } = await post(await form('portada', { 'hero.subtitle': 'Bien', 'hero.cta': '<i>x</i>' }));
    expect(res.headers.get('Location')).toBe('/admin/textos/portada');
    expect(jar.sets[0]).toMatchObject({ name: '__Host-flash', options: { httpOnly: true } });
    const flash = JSON.parse(Buffer.from(jar.sets[0]!.value, 'base64url').toString());
    expect(flash).toMatchObject({ form: 'portada', errors: { 'hero.cta': expect.any(String) }, values: { 'hero.subtitle': 'Bien', 'hero.cta': '<i>x</i>' } });
    expect(await t.db.query('SELECT 1 FROM site_texts')).toEqual([]);
  });

  it('doble envío con el mismo token: un solo guardado y aviso de "ya estaba guardado"', async () => {
    const f = await form('portada', { 'hero.cta': 'Uno' });
    expect((await post(f)).res.headers.get('Location')).toBe('/admin/textos/portada?ok=seccion');
    const again = await post({ ...f, 'v.hero.cta': 'Dos' });
    expect(again.res.headers.get('Location')).toBe('/admin/textos/portada?ok=repetido');
    expect((await loadTexts(t.db)).get('hero.cta')!.draft).toBe('Uno');
  });

  it('pedidos mal armados son 400 y no escriben', async () => {
    const base = await form('portada', { 'hero.cta': 'Hola' });
    for (const bad of <Record<string, string>[]>[{ ...base, seccion: 'otra' }, { ...base, form_token: 'corto' }, { ...base, 'rev.hero.cta': 'x' }, { modo: 'guardar-seccion', seccion: 'portada', form_token: tok() }, { ...base, 'v.marca.nombre': 'x', 'rev.marca.nombre': '0' }]) {
      expect((await post(bad)).res.status, JSON.stringify(Object.keys(bad))).toBe(400);
    }
    expect(await t.db.query('SELECT 1 FROM site_texts')).toEqual([]);
  });

  it('sin sesión es 401; con Origin cruzado o ausente el guard responde 403 antes de llegar al endpoint', async () => {
    expect((await post(await form('portada', { 'hero.cta': 'Hola' }), { user: false })).res.status).toBe(401);
    const s = await createSession(t.db, A, new Date('2026-12-13T12:00:00Z'));
    for (const origin of ['https://evil.example', 'null', null]) {
      const url = new URL(`${ORIGIN}/api/admin/textos`);
      const headers: Record<string, string> = {};
      if (origin !== null) headers.origin = origin;
      const next = vi.fn(async () => new Response('ok'));
      const ctx: GuardContext = { request: new Request(url, { method: 'POST', headers }), url, routePattern: '/api/admin/textos', cookies: fakeJar({ '__Host-session': s.token }).jar, locals: {} };
      const response = await guard(ctx, { db: t.db, env: { ADMIN_EMAILS: A }, now: () => new Date('2026-12-13T12:00:00Z') }, next);
      expect([String(origin), response.status]).toEqual([String(origin), 403]);
      expect(next).not.toHaveBeenCalled();
    }
  });
});

describe('después de guardar: la sección con un aviso compacto', () => {
  it('aviso corto y descartable (sin botones de publicar: están arriba) y la sección sigue siendo lo primero', async () => {
    await saveSection(t.db, A, [{ key: 'hero.cta', value: 'Hola', rev: 0 }, { key: 'contact.heading', value: 'Charlemos', rev: 0 }], tok());
    const { html } = await page(SectionPage, '/admin/textos/portada?ok=seccion', { seccion: 'portada' });
    const note = /<div class="adm-note adm-note--compact"[\s\S]*?<\/div>/.exec(html)![0];
    expect(note).toContain('<p>Listo, guardamos tus cambios. Todavía no se ven en la página.</p>');
    expect(note).toContain('role="status"');
    expect(note).toContain('data-dismissible');
    expect(note).toMatch(/<button type="button" class="adm-note-close" data-dismiss aria-label="Cerrar el aviso" hidden>Cerrar<\/button>/);
    expect(note).not.toMatch(/<a /);
    // el aviso va antes de la sección, pero el cartel grande y las listas de cambios ya no están en las pantallas de edición
    expect(html.indexOf('adm-note--compact')).toBeLessThan(html.indexOf('data-editor'));
    for (const w of ['Hiciste cambios que todavía no se ven', 'Textos cambiados', 'Textos que cambiaste']) expect(html).not.toContain(w);
    expect(html).not.toMatch(/setTimeout|aria-live="off"|data-autohide/);
    // con una clave inventada en la URL no se muestra nada raro
    expect((await page(SectionPage, '/admin/textos/portada?ok=<script>', { seccion: 'portada' })).html).not.toContain('<script>');
  });

  it('el inicio de textos ya no trae el cartel grande de cambios (la barra de arriba lo marca)', async () => {
    await saveSection(t.db, A, [{ key: 'hero.cta', value: 'Hola', rev: 0 }], tok());
    const { html } = await page(TextsHome, '/admin/textos');
    expect(html).not.toContain('Hiciste cambios que todavía no se ven');
    expect(html).toContain('Hay cambios que todavía no se ven'); // la marca de la sección Portada en la lista
    expect(html).toMatch(/aria-label="Publicar: hay cambios sin publicar"/);
  });
});

describe('lo primero que se ve es la sección y la barra de arriba', () => {
  const main = (html: string) => /<main id="main" class="adm-main">([\s\S]*)<\/main>/.exec(html)![1]!;
  const header = (html: string) => /<header[\s\S]*?<\/header>/.exec(html)![0];

  it('la sección es el primer contenido: antes de ella no hay título, explicación ni cartel; el título corto va en el encabezado', async () => {
    for (const s of SECTIONS) {
      const { html } = await page(SectionPage, `/admin/textos/${s.id}`, { seccion: s.id });
      const before = main(html).slice(0, main(html).indexOf('<section class="adm-ed"'));
      expect(main(html).startsWith('<section class="adm-ed"') || /^<noscript>/.test(main(html)), s.id).toBe(true);
      // lo único posible antes: el aviso para quien no tiene JS (dentro de <noscript>)
      expect(before.replace(/<noscript>[\s\S]*?<\/noscript>/g, ''), s.id).toBe('');
      expect(main(html).replace(stageOf(html), ''), s.id).not.toContain('<h1'); // el h1 de la pantalla es el del encabezado (el de la portada dibujada es parte de la página)
      expect(header(html), s.id).toContain(`<h1 class="adm-bar-title">${s.title}</h1>`);
      for (const w of ['Tocá un texto para cambiarlo', 'Así se ve esta parte de la página', 'Cada texto con el lápiz', s.intro]) expect(html, `${s.id}: ${w}`).not.toContain(w);
    }
  });

  it('encabezado: "← Volver" y el título corto en una línea, y dos acciones: "Ver cómo queda" (a esa parte) y "Publicar"', async () => {
    const { html } = await page(SectionPage, '/admin/textos/talleres', { seccion: 'talleres' });
    const hd = header(html);
    expect(hd).toMatch(/<nav class="adm-nav"[^>]*><a href="\/admin\/textos" class="adm-back">← Volver<\/a><h1 class="adm-bar-title">Talleres y ferias<\/h1><a href="\/admin" class="adm-home">Inicio<\/a><\/nav>/);
    expect(hd).toContain('<a href="/admin/vista-previa?desde=talleres#talleres" class="btn btn-ghost">Ver cómo queda</a>');
    expect(hd.match(/<(a|button)\b[^>]*class="btn btn-primary adm-publish"/g)).toHaveLength(1);
    expect(hd).toContain('class="adm-bar adm-bar--tools"');
  });

  it('sin cambios pendientes "Publicar" está deshabilitado y sin indicador; con cambios es un enlace con indicador y trae el modal', async () => {
    const clean = (await page(SectionPage, '/admin/textos/portada', { seccion: 'portada' })).html;
    expect(header(clean)).toContain('<button type="button" class="btn btn-primary adm-publish" disabled>Publicar</button>');
    expect(clean).not.toContain('adm-dot');
    expect(clean).not.toContain('data-publish-dialog');
    await saveSection(t.db, A, [{ key: 'hero.cta', value: 'Hola', rev: 0 }], tok());
    const dirty = (await page(SectionPage, '/admin/textos/portada', { seccion: 'portada' })).html;
    expect(header(dirty)).toContain('<a href="/admin/publicar?desde=portada" class="btn btn-primary adm-publish" data-publish-open aria-label="Publicar: hay cambios sin publicar">Publicar<span class="adm-dot" aria-hidden="true"></span></a>');
    expect(header(dirty)).not.toContain('disabled');
    expect(dirty.match(/<dialog[^>]*data-publish-dialog/g)).toHaveLength(1); // el modal de confirmación, una sola vez (el cartel de ayuda es otro)
    expect(dirty).toContain('data-publish-close>No, volver</button>');
  });

  it('el editor no lleva botón flotante: "Ayuda" va dentro de su barra fija de abajo (y abre el cartel sin salir de la pantalla)', async () => {
    const html = (await page(SectionPage, '/admin/textos/portada', { seccion: 'portada' })).html;
    expect(html).not.toContain('adm-fab');
    const bar = /<div class="adm-ed-bar"[\s\S]*?<div class="adm-ed-pad"/.exec(html)![0];
    expect(bar).toContain('<a href="/admin/ayuda" class="btn btn-ghost adm-ed-help" data-help-open>Ayuda</a>');
    expect(bar).toContain('data-ed-undo');
    expect(html).toContain('data-help-dialog');
    expect(html).not.toMatch(/<dialog[^>]* open/);
    expect(read('public/admin-editor.js')).toContain("a.hasAttribute('data-help-open')"); // el editor no intercepta ese enlace
  });

  it('la barra está en inicio de textos, talleres y fotos; y el cartel grande queda solo en el inicio y en /admin/publicar', async () => {
    const [{ default: Events }, { default: Media }, { default: Home }, { default: Publish }] = await Promise.all([
      import('../src/pages/admin/eventos/index.astro'), import('../src/pages/admin/galeria/index.astro'), import('../src/pages/admin/index.astro'), import('../src/pages/admin/publicar/index.astro'),
    ]);
    await saveSection(t.db, A, [{ key: 'hero.cta', value: 'Hola', rev: 0 }], tok());
    for (const [c, path, short] of [[TextsHome, '/admin/textos', 'Cambiar un texto'], [Events, '/admin/eventos', 'Talleres y ferias'], [Media, '/admin/galeria', 'Fotos y videos']] as const) {
      const { html } = await page(c, path);
      expect(html, path).toContain(`<h1 class="adm-bar-title">${short}</h1>`);
      expect(html, path).toContain('>Ver cómo queda</a>');
      expect(html, path).toContain('class="btn btn-primary adm-publish" data-publish-open');
      expect(html, path).not.toContain('Hiciste cambios que todavía no se ven');
      expect(html, path).not.toContain('adm-banner');
    }
    // el Inicio no lleva el cartel grande: dice lo mismo en una línea y la barra de arriba trae "Publicar"
    const home = (await page(Home, '/admin')).html;
    expect(home).not.toContain('Hiciste cambios');
    expect(home).toContain('Hay cambios sin publicar');
    expect(home).toContain('class="btn btn-primary adm-publish" data-publish-open');
    const pub = (await page(Publish, '/admin/publicar')).html;
    expect(pub).toContain('Esto es lo que cambiaste');
    expect(pub).not.toContain('adm-bar--tools'); // la pantalla de publicar ya es la confirmación: sin barra repetida
  });

  it('el encabezado fijo cede en pantallas muy bajas o angostas y el CSS está en la hoja global (sin style=)', () => {
    const layout = read('src/layouts/AdminLayout.astro');
    expect(layout).toMatch(/\.adm-bar--tools \{[^}]*position: [a-z]+; top: 0[^}]*z-index: 40/); // fijo arriba al desplazar (sin escribir la palabra suelta: Tailwind la tomaría por una clase de la hoja pública)
    expect(layout).toMatch(/@media \(max-height: 34rem\), \(max-width: 16rem\) \{ \.adm-bar--tools \{ position: static; \}/);
    expect(layout).toMatch(/\.adm-tools \.btn \{[^}]*min-height: 56px[^}]*font-size: 1\.25rem/);
    expect(layout).toMatch(/\.adm-bar-title \{[^}]*font-size: 1\.25rem/);
    expect(layout).not.toMatch(/\sstyle=/);
  });
});

describe('Deshacer, contador y aviso al salir (el script, en el archivo)', () => {
  const js = read('public/admin-editor.js');
  const strings = [...js.matchAll(/'([^'\n]*[a-záéíóú][^'\n]* [^'\n]*)'/g)].map((m) => m[1]!);

  it('nunca escribe HTML ni usa contenteditable: solo textContent y value', () => {
    expect(js.replace(/\/\/.*$/gm, '')).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|contenteditable|setAttribute\('style'|\.cssText/i);
  });

  it('guarda solo: sin beforeunload ni botón Guardar, con Deshacer del último cambio, cola, reintento y copia en este celular', () => {
    expect(js).not.toContain('beforeunload');
    expect(js).not.toContain('data-ed-save');
    expect(js).not.toContain("'Cambiaste '");
    for (const w of ["'Guardando…'", 'Sin internet: lo guardamos apenas vuelva', 'Recuperamos lo que escribiste.', 'Tu sesión se cerró. Lo que escribiste queda en este celular: tocá Entrar de nuevo.', 'Otra persona cambió este texto. Mirá lo último que hay.', 'Traer lo último', "'Guardado. Tus clientas lo ven cuando tocás Publicar.'", "'Tocá para cambiar: '", 'Cambiar la palabra en verde (opcional)', "'Te quedan '", "'online'", "'pagehide'", "'visibilitychange'", 'keepalive: true', 'sessionStorage', "'Accept': 'application/json'"]) expect(js, w).toContain(w);
  });

  it('el vocabulario de lo que se le muestra a las dueñas no usa jerga', () => {
    const forbidden = /\b(borradores?|estado|papelera|caracteres|token|vercel|deploy|base de datos|mp4|webm|px|slug)\b/i;
    expect(strings.length).toBeGreaterThan(8);
    for (const s of strings) expect(s, s).not.toMatch(forbidden);
    for (const f of ['src/components/SectionEditor.astro', 'src/components/PublishModal.astro', 'src/components/PendingList.astro']) {
      const text = read(f).replace(/^---[\s\S]*?---/, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
      expect(text, f).not.toMatch(forbidden);
    }
  });
});

describe('CSS del editor y del modal', () => {
  const css = (f: string) => /<style is:global>([\s\S]*?)<\/style>/.exec(read(f))![1]!;
  const rules = (c: string) => [...c.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));
  const size = (body: string) => /font-size:\s*([\d.]+)rem/.exec(body)?.[1];

  it('todo lo del panel es de 18 px o más (20 px los controles) y los botones de 56 px; el contenido dibujado se excluye de forma explícita', () => {
    const editor = rules(css('src/components/SectionEditor.astro'));
    const modal = rules(css('src/components/PublishModal.astro'));
    const exempt = (sel: string) => sel.startsWith('.adm-ed-canvas'); // la parte de la página: reproduce el tamaño real del sitio
    expect(editor.filter((r) => exempt(r.sel)).map((r) => r.sel)).toEqual(['.adm-ed-canvas .pt-24', '.adm-ed-canvas']); // solo el contenido dibujado (y el aire de arriba de la portada, que no es letra)
    for (const r of [...editor, ...modal]) {
      if (exempt(r.sel)) continue;
      const s = size(r.body);
      if (s) expect(Number(s), `${r.sel} font-size`).toBeGreaterThanOrEqual(1.125);
    }
    const get = (list: typeof editor, sel: string) => list.find((r) => r.sel === sel)!.body;
    for (const [list, sel] of [[editor, '.adm-ed-bar .btn'], [editor, '.adm-ed-box .btn'], [modal, '.pm-dialog .pm-btn']] as const) {
      expect(get(list, sel), sel).toContain('min-height: 56px');
      expect(size(get(list, sel)), sel).toBe('1.25');
    }
    expect(get(editor, '.adm-ed-bar')).toContain('env(safe-area-inset-bottom)');
    expect(get(editor, '.adm-ed-box label')).toContain('font-size: 1.25rem');
    expect(get(modal, '.pm-dialog')).toContain('font-size: 1.25rem');
  });

  it('sin atributos style ni scripts inline: la hoja es global y los scripts son archivos', () => {
    for (const f of ['src/components/SectionEditor.astro', 'src/components/PublishModal.astro', 'src/components/PendingList.astro', 'src/pages/admin/textos/[seccion].astro', 'src/pages/admin/publicar/index.astro']) {
      const src = read(f);
      expect(src, f).not.toMatch(/\sstyle=/);
      for (const m of src.matchAll(/<script\b[^>]*>/g)) expect(m[0], f).toMatch(/\ssrc="\/admin-(editor|publish)\.js"/);
      for (const m of src.matchAll(/<style\b[^>]*>/g)) expect(m[0], f).toContain('is:global');
    }
  });
});

describe('el sitio público no emite nada de la edición en línea', () => {
  const site = () => siteSchema.parse(es);
  const props = (extra: object = {}) => ({ site: site(), events: [], gallery: [], testimonials: site().clients.items, faq: site().faq.items, ...extra });

  it('la home pública y la vista previa completa no tienen data-live-key ni marcas del editor', async () => {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const marks = { draftSections: [], draftEvents: [], draftMedia: [] };
    for (const html of [await c.renderToString(HomePage as never, { props: props(), request: new Request(`${ORIGIN}/es/`) }), await c.renderToString(HomePage as never, { props: props({ preview: marks }), request: new Request(`${ORIGIN}/es/`) }), (await page(Preview, '/admin/vista-previa')).html]) {
      for (const w of ['data-live', 'adm-ed', 'admin-editor', 'admin-live']) expect(html, w).not.toContain(w);
    }
  });

  it('cada parte, dibujada sin `live`, no emite claves (ni con preview)', async () => {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    for (const part of ['hero', 'hacemos', 'talleres', 'galeria', 'clientes', 'encargar', 'faq', 'contacto']) {
      for (const preview of [false, { draftSections: [], draftEvents: [], draftMedia: [] }]) {
        expect(await c.renderToString(HomeSections as never, { props: props({ part, preview }) }), part).not.toContain('data-live');
      }
    }
  });
});

describe('CSP del panel con la barra de arriba y el aviso', () => {
  it('panel-csp-check solo nombra componentes que existen y revisa los nuevos del panel', () => {
    for (const n of PANEL_COMPONENTS) expect(existsSync(new URL(`../src/components/${n}.astro`, import.meta.url)), n).toBe(true);
    for (const n of ['SectionEditor', 'AdminNote', 'PublishModal', 'EventForm', 'MediaForm']) expect(PANEL_COMPONENTS).toContain(n);
    expect(PANEL_COMPONENTS).not.toContain('TextFieldCard');
  });

  it('la fuente real del layout, el editor, el aviso y los formularios cumple la regla (sin style=, sin <style> suelto, sin script inline)', () => {
    const files = ['src/layouts/AdminLayout.astro', 'src/components/SectionEditor.astro', 'src/components/AdminNote.astro', 'src/components/EventForm.astro', 'src/components/MediaForm.astro', 'src/pages/admin/textos/[seccion].astro', 'src/pages/admin/textos/[seccion]/[campo].astro', 'src/pages/admin/textos/index.astro', 'src/pages/admin/eventos/index.astro', 'src/pages/admin/galeria/index.astro'];
    const sources = Object.fromEntries(files.map((f) => [f, read(f)]));
    expect(checkPanelBuild({ manifest: { routes: [], inlinedScripts: [] }, chunks: {}, sources })).toEqual([]);
    // y el chequeo sigue atrapando lo que tiene que atrapar
    const bad = checkPanelBuild({ manifest: { routes: [], inlinedScripts: [] }, chunks: {}, sources: { 'a.astro': '<p style="x"></p><script is:inline>1</script><style>p{}</style>' } });
    expect(bad).toHaveLength(3);
  });

  it('el editor y el aviso escriben solo con textContent / value y el aviso no usa temporizadores', () => {
    const js = read('public/admin.js');
    expect(js.replace(/\/\/.*$/gm, '')).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
    expect(read('public/admin-editor.js')).not.toMatch(/data-help(?!-open)|data-example|m\.help|m\.example/);
  });
});
