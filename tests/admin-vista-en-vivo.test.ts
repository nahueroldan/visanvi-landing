// Tarjeta "Así se va a ver" (vista en vivo, opción 1): la parte real de la página dentro de la pantalla de cada texto.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultText, fieldSlug, getField, HOME_PART, screensOf, SECTIONS, TEXT_FIELDS } from '../src/lib/editable-texts';
import { saveText, savePair } from '../src/lib/texts-repo';
import { checkPanelBuild } from '../scripts/panel-csp-check.mjs';
import { FakeEl, fakeDocument } from './helpers/fake-dom';
import { withoutPreview } from './helpers/live';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import HomePage from '../src/components/HomePage.astro';
import HomeSections from '../src/components/HomeSections.astro';
import Field from '../src/pages/admin/textos/[seccion]/[campo].astro';
import Section from '../src/pages/admin/textos/[seccion].astro';
import Preview from '../src/pages/admin/vista-previa.astro';
import es from '../src/content/site/es.json';
import { siteSchema } from '../src/lib/schemas';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE site_texts, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false, last_publish_at = NULL`);
  vi.unstubAllEnvs();
});

const ORIGIN = 'https://visanvi.example';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

async function renderPage(component: unknown, path: string, params: Record<string, string>) {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const res = await c.renderToResponse(component as never, { request: new Request(`${ORIGIN}${path}`), locals: { user }, params } as never);
  return { res, html: await res.text() };
}
const field = (s: string, f: string) => renderPage(Field, `/admin/textos/${s}/${f}`, { seccion: s, campo: f });
const cardOf = (html: string) => /<section class="paper adm-live"[\s\S]*?Ver la página completa<\/a>/.exec(html)![0];
const bodyOf = (html: string) => /<div class="adm-live-body"[\s\S]*?(?=<div class="adm-actions"><a [^>]*>Ver la página completa)/.exec(html)![0];
const keysIn = (html: string) => [...html.matchAll(/data-live-key="([^"]+)"/g)].map((m) => m[1]!);

describe('la tarjeta "Así se va a ver" en la pantalla de cada texto', () => {
  it('cada texto de cada sección trae la tarjeta con su parte de la página y las claves de la lista blanca', async () => {
    for (const s of SECTIONS) {
      for (const f of screensOf(s.id)) {
        const { res, html } = await field(s.id, fieldSlug(f));
        const where = `${s.id}/${fieldSlug(f)}`;
        expect(res.status, where).toBe(200);
        const card = cardOf(html);
        const body = bodyOf(html);
        expect(card, where).toContain('Así se va a ver (todavía no está en la página)');
        expect(card, where).toContain(`<a href="/admin/vista-previa#${s.anchor}" class="btn btn-ghost">Ver la página completa</a>`);
        // el bloque dibujado no se lee dos veces ni se puede tocar
        expect(body, where).toMatch(/^<div class="adm-live-body" aria-hidden="true" inert>/);
        // la región que anuncia es un texto aparte, de cortesía (no el bloque, que cambia letra por letra)
        expect(card, where).toMatch(/<p class="adm-hint" role="status" aria-live="polite" data-live-status><\/p>/);
        expect(body, where).not.toContain('aria-live');
        // todas las claves del bloque están en la lista blanca, y el texto que se edita está
        const keys = keysIn(body);
        expect(keys.length, where).toBeGreaterThan(0);
        for (const k of keys) expect(getField(k), `${where}: ${k}`).not.toBeNull();
        expect(keys, where).toContain(f.key);
        // el bloque es el de la sección que corresponde
        expect(HOME_PART[s.id], where).toBeTruthy();
        for (const k of keys) expect(getField(k)!.section, `${where}: ${k}`).toBe(s.id);
        // el campo del formulario avisa qué clave es y su máximo
        expect(html, where).toContain(`data-live="${f.key}"`);
        expect(html, where).toContain(`data-live-max="${f.max}"`);
        expect(html, where).toContain('src="/admin-live.js"');
      }
    }
  });

  it('todos los textos editables aparecen en alguna tarjeta (ninguno queda sin ver)', async () => {
    const seen = new Set<string>();
    for (const s of SECTIONS) {
      const { html } = await field(s.id, fieldSlug(screensOf(s.id)[0]!));
      for (const k of keysIn(bodyOf(html))) seen.add(k);
    }
    const expected = TEXT_FIELDS.map((f) => f.key).filter((k) => k !== 'hero.highlight'); // la palabra en verde va dentro del título
    expect(expected.filter((k) => !seen.has(k))).toEqual([]);
  });

  it('el título y la palabra en verde: una sola clave en el h1 y la pincelada adentro', async () => {
    const { html } = await field('portada', 'hero-title');
    const body = bodyOf(html);
    expect(keysIn(body).filter((k) => k === 'hero.title')).toHaveLength(1);
    expect(keysIn(body)).not.toContain('hero.highlight');
    expect(body).toMatch(/<h1[^>]*data-live-key="hero.title"[^>]*>Macetas <span class="brush">pintadas a mano<\/span>, kokedamas y talleres<\/h1>/);
    expect(html).toContain('data-live="hero.highlight"');
  });

  it('sin JS la tarjeta muestra lo guardado (el borrador) y el formulario sigue completo', async () => {
    await saveText(t.db, A, 'hero.subtitle', 'Un subtítulo nuevo');
    const { html } = await field('portada', 'hero-subtitle');
    expect(bodyOf(html)).toMatch(/data-live-key="hero.subtitle">Un subtítulo nuevo<\/p>/);
    // el aviso de la palabra en verde y el resumen arrancan vacíos y ocultos: no dependen de JS para el resto
    expect(html).toContain('data-live-warn hidden');
    expect(html).toMatch(/<form method="post" action="\/api\/admin\/textos"[^>]*id="editar"/);
    expect(html).toContain('required');
    expect(html).toContain('maxlength="300"');
    expect(html).toContain('Guardar este texto');
    // el script es un archivo con defer: sin él nada falla
    expect(html).toContain('<script src="/admin-live.js" defer>');
    expect(html).not.toMatch(/\sstyle=|<style|onclick=|oninput=/);
  });

  it('la tarjeta muestra el borrador, o el publicado, o el de siempre', async () => {
    expect(bodyOf((await field('portada', 'hero-cta')).html)).toContain(`>${defaultText('hero.cta')}</span>`);
    await saveText(t.db, A, 'hero.cta', 'Hablemos');
    expect(bodyOf((await field('portada', 'hero-cta')).html)).toContain('>Hablemos</span>');
  });

  it('avisa cuándo se ve un texto que solo aparece en ciertos casos', async () => {
    expect(cardOf((await field('talleres', 'events-empty')).html)).toContain('cuando no hay talleres ni ferias próximos');
    expect(cardOf((await field('galeria', 'gallery-intro')).html)).toContain('cuando ya hay fotos o videos cargados');
    expect(bodyOf((await field('galeria', 'gallery-intro')).html)).toContain('data-live-key="gallery.intro"');
    expect(cardOf((await field('portada', 'hero-cta')).html)).not.toContain('cuando no hay');
  });

  it('el texto escrito se escapa también en la tarjeta (nunca se interpreta como código)', async () => {
    await t.pg.exec(`INSERT INTO site_texts (key, draft, has_draft, updated_by) VALUES ('hero.subtitle', to_jsonb('<img src=x onerror=alert(1)>'::text), true, 'x')`);
    const { html } = await field('portada', 'hero-subtitle');
    expect(html).not.toContain('<img src=x');
  });

  it('en las pantallas de listas (clientes y preguntas) la tarjeta se ve sin actualizarse en vivo', async () => {
    for (const [s, anchor] of [['clientes', 'clientes'], ['preguntas', 'faq']] as const) {
      const { html } = await renderPage(Section, `/admin/textos/${s}`, { seccion: s });
      const card = cardOf(html);
      expect(card).toContain('Así se va a ver (todavía no está en la página)');
      expect(card).toContain(`href="/admin/vista-previa#${anchor}"`);
      expect(card).toContain('Se actualiza cuando guardás');
      expect(html).not.toContain('data-live-card');
      expect(html).not.toContain('data-live-key');
      expect(html).not.toContain('admin-live.js');
    }
  });

  it('la tarjeta no tiene estilos ni scripts inline y el texto propio del panel es el de las clases del panel', async () => {
    const { html } = await field('portada', 'hero-title');
    const card = cardOf(html);
    expect(card).not.toMatch(/\sstyle=|<style|<script(?![^>]*\ssrc=)/);
    // fuera del bloque de ejemplo (que reproduce el tamaño del sitio y queda afuera de la regla de 20 px) solo hay clases del panel
    const outside = card.replace(bodyOf(html), '');
    for (const m of outside.matchAll(/class="([^"]+)"/g)) for (const c of m[1]!.split(' ')) expect(['paper', 'adm-live', 'adm-hint', 'adm-live-warn', 'adm-actions', 'btn', 'btn-ghost']).toContain(c);
  });
});

describe('el sitio público no emite nada de la vista en vivo', () => {
  const site = () => siteSchema.parse(es);
  const props = (extra: object = {}) => ({ site: site(), events: [], gallery: [], testimonials: site().clients.items, faq: site().faq.items, ...extra });

  it('la home pública no tiene data-live-key ni la tarjeta, y la vista previa completa tampoco', async () => {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const pub = await c.renderToString(HomePage as never, { props: props(), request: new Request(`${ORIGIN}/es/`) });
    for (const s of ['data-live', 'adm-live', 'admin-live']) expect(pub, s).not.toContain(s);
    const prev = await c.renderToString(HomePage as never, { props: props({ preview: { draftSections: [], draftEvents: [], draftMedia: [] } }), request: new Request(`${ORIGIN}/es/`) });
    for (const s of ['data-live', 'adm-live', 'admin-live']) expect(prev, s).not.toContain(s);
    const { html } = await renderPage(Preview, '/admin/vista-previa', {});
    expect(html).not.toContain('data-live');
  });

  it('cada parte, dibujada sin `live`, no emite claves (ni con preview)', async () => {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    for (const part of ['hero', 'hacemos', 'talleres', 'galeria', 'clientes', 'encargar', 'faq', 'contacto']) {
      for (const preview of [false, { draftSections: [], draftEvents: [], draftMedia: [] }]) {
        const html = await c.renderToString(HomeSections as never, { props: props({ part, preview }) });
        expect(html, part).not.toContain('data-live');
      }
    }
  });
});

describe('public/admin-live.js', () => {
  const src = read('public/admin-live.js');
  it('escribe solo con textContent: nunca HTML', () => {
    expect(src).toContain('textContent');
    for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', 'createContextualFragment', 'DOMParser', 'srcdoc', 'setAttribute(\'style\'', '.style.cssText']) expect(src, bad).not.toContain(bad);
  });
  it('es un archivo externo y no toca el servidor', () => {
    expect(src).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|document\.cookie/);
  });
});

// ---------------------------------------------------------------------------
// Comportamiento del script, con un DOM mínimo en memoria
// ---------------------------------------------------------------------------
const DEFAULT_TITLE = defaultText('hero.title');
const DEFAULT_HI = defaultText('hero.highlight');
function setup(o: { reduced?: boolean } = {}) {
  const root = new FakeEl('BODY');
  const card = root.appendChild(new FakeEl('SECTION', { 'data-live-card': '' }));
  const status = card.appendChild(new FakeEl('P', { 'data-live-status': '' }));
  const warn = card.appendChild(new FakeEl('P', { 'data-live-warn': '' })); warn.hidden = true;
  const h1 = card.appendChild(new FakeEl('H1', { 'data-live-key': 'hero.title' }));
  const sub = card.appendChild(new FakeEl('P', { 'data-live-key': 'hero.subtitle' }));
  const form = root.appendChild(new FakeEl('FORM', { id: 'editar' }));
  const title = form.appendChild(new FakeEl('INPUT', { 'data-live': 'hero.title', 'data-live-max': '100', 'data-live-default': DEFAULT_TITLE }));
  const hi = form.appendChild(new FakeEl('INPUT', { 'data-live': 'hero.highlight', 'data-live-max': '60', 'data-live-default': DEFAULT_HI }));
  const body = form.appendChild(new FakeEl('TEXTAREA', { 'data-live': 'hero.subtitle', 'data-live-max': '300', 'data-live-default': 'Texto de siempre' }));
  const area = body;
  title.value = DEFAULT_TITLE; hi.value = DEFAULT_HI; area.value = 'Hola';
  sub.textContent = 'Hola';
  const win = { matchMedia: () => ({ matches: !o.reduced }), setTimeout, clearTimeout };
  vm.runInNewContext(read('public/admin-live.js'), { document: fakeDocument(root), window: win });
  const type = (el: FakeEl, v: string) => { el.value = v; el.fire('input'); };
  return { root, card, status, warn, h1, sub, title, hi, area, type };
}

describe('public/admin-live.js: comportamiento', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('al escribir cambia el texto del bloque con textContent, sin crear elementos', () => {
    const s = setup();
    s.type(s.area, '<img src=x onerror=alert(1)> & "comillas"');
    expect(s.sub.textContent).toBe('<img src=x onerror=alert(1)> & "comillas"');
    expect(s.sub.children).toHaveLength(0);
    expect(s.sub.childNodes).toHaveLength(1);
  });

  it('el título se arma con la palabra en verde en su primera aparición', () => {
    const s = setup();
    s.type(s.title, 'Plantas con alma, plantas con amor');
    s.type(s.hi, 'plantas con');
    expect(s.h1.childNodes.map((n) => n.textContent)).toEqual(['Plantas con alma, ', 'plantas con', ' amor']);
    expect(s.h1.children).toHaveLength(1);
    expect(s.h1.children[0]!.className).toBe('brush');
    expect(s.warn.hidden).toBe(true);
  });

  it('tolera el espacio de no separar (U+00A0) entre el título y la palabra en verde, como el guardado', () => {
    const s = setup();
    s.type(s.title, 'Macetas pintadas a mano y más');
    s.type(s.hi, 'pintadas a mano');
    expect(s.h1.children[0]!.textContent).toBe('pintadas a mano');
    expect(s.warn.hidden).toBe(true);
    s.type(s.title, 'Macetas pintadas a mano y más');
    s.type(s.hi, 'pintadas a mano');
    expect(s.h1.children[0]!.textContent).toBe('pintadas a mano');
    expect(s.warn.hidden).toBe(true);
  });

  it('avisa si la palabra en verde no está en el título (o está vacía) y no pone pincelada', () => {
    const s = setup();
    s.type(s.title, 'Un título nuevo');
    s.type(s.hi, 'otra cosa');
    expect(s.h1.children).toHaveLength(0);
    expect(s.h1.textContent).toBe('Un título nuevo');
    expect(s.warn.hidden).toBe(false);
    expect(s.warn.textContent).toBe('La palabra en verde tiene que estar escrita igual dentro del título.');
    s.type(s.hi, '');
    expect(s.warn.textContent).toBe('La palabra en verde no puede quedar vacía.');
    s.type(s.hi, 'título');
    expect(s.warn.hidden).toBe(true);
    expect(s.h1.children[0]!.textContent).toBe('título');
  });

  it('vacío: se ve el texto de siempre, en gris, y vuelve a lo escrito al seguir', () => {
    const s = setup();
    s.type(s.area, '   ');
    expect(s.sub.textContent).toBe('Texto de siempre');
    expect(s.sub.classList.contains('adm-live-empty')).toBe(true);
    s.type(s.area, 'Ya escribí');
    expect(s.sub.textContent).toBe('Ya escribí');
    expect(s.sub.classList.contains('adm-live-empty')).toBe(false);
    s.type(s.title, '');
    expect(s.h1.textContent).toBe(DEFAULT_TITLE);
    expect(s.h1.children[0]!.textContent).toBe(DEFAULT_HI);
    expect(s.h1.classList.contains('adm-live-empty')).toBe(true);
    expect(s.warn.hidden).toBe(true);
  });

  it('límite de largo: se corta en el máximo (contando letras, no unidades) y no rompe emojis', () => {
    const s = setup();
    s.type(s.area, '🌿'.repeat(305));
    expect([...s.sub.textContent]).toHaveLength(300);
    expect(s.sub.textContent).toBe('🌿'.repeat(300));
    s.type(s.area, `a${'b'.repeat(299)}`);
    expect(s.sub.textContent).toHaveLength(300);
  });

  it('las líneas pierden los saltos y los párrafos los conservan; se recorta lo de los costados', () => {
    const s = setup();
    s.type(s.title, '  Uno\ndos  ');
    expect(s.h1.textContent).toBe('Uno dos');
    s.type(s.area, ' Uno\r\ndos ');
    expect(s.sub.textContent).toBe('Uno\ndos');
  });

  it('el aviso para lectores de pantalla se da una sola vez, cuando se deja de escribir', () => {
    const s = setup();
    s.type(s.title, 'H'); s.type(s.title, 'Ho'); s.type(s.title, 'Hola pintadas a mano');
    expect(s.status.textContent).toBe('');
    vi.advanceTimersByTime(1400);
    expect(s.status.textContent).toBe('');
    vi.advanceTimersByTime(200);
    expect(s.status.textContent).toBe('Así queda: Hola pintadas a mano');
    s.type(s.title, '');
    vi.advanceTimersByTime(1600);
    expect(s.status.textContent).toBe('Todavía no escribiste nada: se ve el texto de siempre.');
  });

  it('el destello solo ocurre sin pedir menos movimiento y no se repite en cada letra', () => {
    const calm = setup({ reduced: true });
    calm.type(calm.area, 'Chau');
    expect(calm.sub.animations).toHaveLength(0);
    const s = setup();
    expect(s.sub.animations).toHaveLength(0); // al abrir la pantalla no destella
    s.type(s.area, 'Chau');
    expect(s.sub.animations).toHaveLength(1);
    expect(JSON.stringify(s.sub.animations[0])).toContain('backgroundColor');
    expect(JSON.stringify(s.sub.animations[0])).not.toMatch(/width|height|margin|top|left|transform/);
    s.type(s.area, 'Chaus');
    expect(s.sub.animations).toHaveLength(1);
  });

  it('al abrir la pantalla toma lo que ya tiene el formulario (por ejemplo tras un error al guardar)', () => {
    const s = setup();
    expect(s.h1.children[0]!.textContent).toBe(DEFAULT_HI);
    expect(s.h1.textContent).toBe(DEFAULT_TITLE);
  });
});

describe('CSP del panel y la tarjeta', () => {
  it('panel-csp-check incluye los componentes nuevos', () => {
    const check = read('scripts/panel-csp-check.mjs');
    for (const n of ['HomeSections', 'LiveText']) expect(check).toMatch(new RegExp(`PREVIEW_SHARED = \\[[^\\]]*'${n}'`));
    expect(check).toMatch(/\['EventForm'[^\]]*'LivePreviewCard'/);
  });
  it('un style= fijo en la parte compartida de la home se rechaza; uno apagado en la vista previa, no', () => {
    const base = { manifest: { routes: [], inlinedScripts: [] }, chunks: {}, sources: {} };
    const bad = checkPanelBuild({ ...base, previewSources: { 'src/components/HomeSections.astro': '<p style="color:red"></p>' } });
    expect(bad).toEqual([expect.stringContaining('HomeSections.astro')]);
    const good = checkPanelBuild({ ...base, previewSources: { 'src/components/HomeSections.astro': '<p style={sty(0)} data-live-key={lk(\'a\')}></p>' } });
    expect(good).toEqual([]);
  });
  it('la fuente real de los componentes nuevos cumple la regla', () => {
    const previewSources = Object.fromEntries(['HomeSections', 'LiveText', 'HomePage'].map((n) => [`src/components/${n}.astro`, read(`src/components/${n}.astro`)]));
    const sources = Object.fromEntries(['LivePreviewCard', 'TextFieldCard'].map((n) => [`src/components/${n}.astro`, read(`src/components/${n}.astro`)]));
    expect(checkPanelBuild({ manifest: { routes: [], inlinedScripts: [] }, chunks: {}, sources, previewSources })).toEqual([]);
  });
  it('el CSS de la tarjeta vive en el archivo global del panel y el zoom depende del ancho de la ventana', () => {
    const css = read('src/layouts/AdminLayout.astro');
    expect(css).toMatch(/\.adm-live-zoom \{[^}]*zoom: 0\.8/);
    expect(css).toMatch(/@media \(min-width: 64rem\) \{ \.adm-live-zoom \{ zoom: /);
    expect(css).toMatch(/\.adm-live-body \{[^}]*overflow: clip/);
    // el destello solo cambia el color de fondo: nada de lugar ni tamaño
    expect(read('public/admin-live.js')).not.toMatch(/translate|scale\(|\bwidth\b.*animate/);
    // los títulos del panel no pisan a los de la página dibujada
    expect(css).toContain(':where(:not(.adm-live-body *))');
  });
});

describe('guardado del par título y palabra en verde, tal como la tarjeta lo anticipa', () => {
  it('lo que la tarjeta marca como "no está en el título" es lo que el guardado rechaza', async () => {
    const r = await savePair(t.db, A, 'Un título nuevo', 'otra cosa');
    expect(r.ok).toBe(false);
    expect((await savePair(t.db, A, 'Macetas pintadas a mano', 'pintadas a mano')).ok).toBe(true);
  });
});
