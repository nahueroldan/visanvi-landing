// Editor en línea por sección (tanda 2C): la sección dibujada con los componentes del sitio, editable en su lugar, y el guardado
// de varios textos a la vez (todo o nada). El comportamiento del script en un navegador real se probó aparte (docs/admin-design.md).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { readFileSync } from 'node:fs';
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
import SectionPage from '../src/pages/admin/textos/[seccion].astro';
import TextsHome from '../src/pages/admin/textos/index.astro';
import { POST as textos } from '../src/pages/api/admin/textos/index';
import es from '../src/content/site/es.json';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec(`TRUNCATE site_texts, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false, last_change_at = NULL, last_publish_at = NULL`); });

const ORIGIN = 'https://visanvi.example';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const EDITABLE = SECTIONS.filter((s) => s.id !== 'clientes' && s.id !== 'preguntas');
const tok = () => 'tok' + Math.random().toString(36).slice(2).padEnd(22, 'x');
const revOf = async (k: string) => (await loadTexts(t.db)).get(k)?.rev ?? 0;
const stageOf = (html: string) => /<div class="adm-ed-stage"[\s\S]*?(?=<form method="post" action="\/api\/admin\/textos" class="adm-ed-bar")/.exec(html)![0];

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
      // la barra de guardar existe, está oculta hasta que corre el script y trae token de un solo uso
      expect(html, s.id).toMatch(/<form method="post" action="\/api\/admin\/textos" class="adm-ed-bar" data-ed-bar hidden aria-label="Guardar los cambios">/);
      expect(html, s.id).toMatch(/name="form_token" value="[A-Za-z0-9_-]{22,}"/);
      expect(html, s.id).toContain('name="modo" value="guardar-seccion"');
      expect(html, s.id).toContain('<script src="/admin-editor.js" defer>');
      expect(html, s.id).toContain('Editar con formulario');
      expect(html, s.id).toContain('Cambiar este texto'); // las pantallas por texto siguen como alternativa y fallback sin JS
      expect(html, s.id).toContain('data-ed-save disabled');
    }
  });

  it('la lista blanca completa está cubierta: todos los textos de las secciones sueltas aparecen en algún editor', async () => {
    const seen = new Set<string>();
    for (const s of EDITABLE) for (const m of (await page(SectionPage, `/admin/textos/${s.id}`, { seccion: s.id })).html.matchAll(/data-ed-field data-key="([^"]+)"/g)) seen.add(m[1]!);
    const expected = TEXT_FIELDS.filter((f) => EDITABLE.some((s) => s.id === f.section)).map((f) => f.key);
    expect([...seen].sort()).toEqual(expected.sort());
  });

  it('clientes y preguntas siguen con su pantalla de listas (sin editor en línea)', async () => {
    for (const id of ['clientes', 'preguntas']) {
      const { html } = await page(SectionPage, `/admin/textos/${id}`, { seccion: id });
      expect(html, id).not.toContain('data-editor');
      expect(html, id).not.toContain('admin-editor.js');
    }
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
    const stale = await saveSection(t.db, A, [{ key: 'hero.highlight', value: 'alma', rev: 1 }, { key: 'hero.title', value: 'Plantas con alma y color', rev: 1 }], tok());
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
  it('guarda y redirige al inicio de textos con el aviso', async () => {
    const { res } = await post(await form('portada', { 'hero.subtitle': 'Desde el editor', 'hero.cta': 'Escribinos' }));
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/textos?ok=seccion&s=portada');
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
    expect((await post(f)).res.headers.get('Location')).toBe('/admin/textos?ok=seccion&s=portada');
    const again = await post({ ...f, 'v.hero.cta': 'Dos' });
    expect(again.res.headers.get('Location')).toBe('/admin/textos?ok=repetido&s=portada');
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

describe('después de guardar: inicio de textos con el aviso y lo que falta publicar', () => {
  it('aviso grande que no desaparece solo, qué secciones cambiaron y los botones "Publicar en la página" y "Ver cómo queda"', async () => {
    await saveSection(t.db, A, [{ key: 'hero.cta', value: 'Hola', rev: 0 }, { key: 'contact.heading', value: 'Charlemos', rev: 0 }], tok());
    const { html } = await page(TextsHome, '/admin/textos?ok=seccion&s=portada');
    expect(html).toContain('<p>Listo, guardamos tus cambios. Todavía no se ven en la página.</p>');
    expect(html).toContain('role="status"');
    expect(html).toContain('Hiciste cambios que todavía no se ven');
    expect(html).toContain('Textos cambiados: <strong>Portada, Contacto</strong>');
    expect(html).toMatch(/<a href="\/admin\/vista-previa" class="btn btn-ghost">Ver cómo queda<\/a>/);
    expect(html).toMatch(/<a href="\/admin\/publicar" class="btn btn-primary" data-publish-open>Publicar en la página<\/a>/);
    expect(html).not.toMatch(/setTimeout|aria-live="off"|data-autohide/);
    // con una clave inventada en la URL no se muestra nada raro
    expect((await page(TextsHome, '/admin/textos?ok=<script>')).html).not.toContain('<script>');
  });
});

describe('Deshacer, contador y aviso al salir (el script, en el archivo)', () => {
  const js = read('public/admin-editor.js');
  const strings = [...js.matchAll(/'([^'\n]*[a-záéíóú][^'\n]* [^'\n]*)'/g)].map((m) => m[1]!);

  it('nunca escribe HTML ni usa contenteditable: solo textContent y value', () => {
    expect(js.replace(/\/\/.*$/gm, '')).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|contenteditable|setAttribute\('style'|\.cssText/i);
  });

  it('trae Deshacer con confirmación simple, el contador "Cambiaste N textos" y el aviso de beforeunload', () => {
    expect(js).toContain("'Cambiaste ' + textos(n)");
    expect(js).toContain("data-ed-undo-yes");
    expect(js).toContain("window.addEventListener('beforeunload'");
    expect(js).toContain('Tenés cambios sin guardar. Si salís, se pierden.');
    expect(js).toContain("'Tocá para cambiar: '");
    expect(js).toContain('Cambiar la palabra en verde (opcional)');
    expect(js).toContain("'Te quedan '");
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
    expect(editor.filter((r) => exempt(r.sel)).map((r) => r.sel)).toEqual(['.adm-ed-canvas']);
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
