// "Volver" con origen: lista blanca de ?desde=, cada pantalla enlaza con su origen, la vista previa tiene su barra fija y
// el cartel de publicar no queda trabado. Las guías explican el modelo final (los textos se guardan solos).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { backTarget, originOf, previewHref, sectionOrigin, withFrom } from '../src/lib/back-targets';
import { SECTIONS } from '../src/lib/editable-texts';
import { saveText } from '../src/lib/texts-repo';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import Help from '../src/pages/admin/ayuda.astro';
import EventsIndex from '../src/pages/admin/eventos/index.astro';
import NewEvent from '../src/pages/admin/eventos/nuevo.astro';
import MediaIndex from '../src/pages/admin/galeria/index.astro';
import NewMedia from '../src/pages/admin/galeria/nueva.astro';
import Home from '../src/pages/admin/index.astro';
import Publish from '../src/pages/admin/publicar/index.astro';
import SectionPage from '../src/pages/admin/textos/[seccion].astro';
import TextsHome from '../src/pages/admin/textos/index.astro';
import Preview from '../src/pages/admin/vista-previa.astro';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE site_texts, events, media, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false`);
});

const ORIGIN = 'https://visanvi.example';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };
const render = async (page: unknown, path: string, params: Record<string, string> = {}) => {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const res = await c.renderToResponse(page as never, { request: new Request(`${ORIGIN}${path}`), locals: { user }, params });
  return res.text();
};
const dirty = async () => { await saveText(t.db, A, 'hero.subtitle', 'Algo nuevo'); await t.pg.exec('UPDATE site_state SET dirty = true'); };
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const attr = (html: string, re: RegExp) => re.exec(html)?.[1];

describe('lista blanca de orígenes', () => {
  it('los orígenes válidos van a su ruta fija con su etiqueta', () => {
    expect(backTarget('inicio')).toMatchObject({ href: '/admin', label: 'Inicio' });
    expect(backTarget('textos')).toMatchObject({ href: '/admin/textos' });
    expect(backTarget('eventos')).toMatchObject({ href: '/admin/eventos', label: 'Talleres y ferias' });
    expect(backTarget('galeria')).toMatchObject({ href: '/admin/galeria', label: 'Fotos y videos' });
    expect(backTarget('publicar')).toMatchObject({ href: '/admin/publicar', label: 'Publicar' });
    expect(backTarget('portada')).toMatchObject({ href: '/admin/textos/portada', label: 'Portada' });
  });

  it('cada sección de textos tiene su origen y ninguno choca con otra pantalla', () => {
    const keys = SECTIONS.map((s) => sectionOrigin(s.id));
    expect(new Set(keys).size).toBe(SECTIONS.length);
    for (const s of SECTIONS) expect(backTarget(sectionOrigin(s.id)).href, s.id).toBe(`/admin/textos/${s.id}`);
    expect(sectionOrigin('galeria')).toBe('textos-galeria');
    expect(backTarget('galeria').href).toBe('/admin/galeria');
  });

  it('lo desconocido o con evasiones cae en el inicio (o en el destino por defecto), nunca en una dirección ajena', () => {
    const bad = ['', ' ', 'otra', 'Portada', 'PORTADA', 'portada ', 'portada/', '/admin/ajustes', '../admin', '..', '//evil.example', 'https://evil.example', 'javascript:alert(1)', '%2f%2fevil.example', '%2e%2e%2f', 'portada%00', 'portada\n', '\\evil', 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'inicio?x=1', 'inicio#x', undefined, null, 5, ['portada'], { a: 1 }];
    for (const v of bad) {
      expect(backTarget(v), String(v)).toMatchObject({ id: 'inicio', href: '/admin' });
      expect(backTarget(v, 'eventos').href, String(v)).toBe('/admin/eventos');
      expect(originOf(v), String(v)).toBeNull();
      expect(withFrom('/admin/publicar', v), String(v)).toBe('/admin/publicar');
      expect(previewHref(v), String(v)).toBe('/admin/vista-previa');
    }
  });

  it('withFrom agrega el origen antes del ancla y previewHref suma el ancla de esa parte', () => {
    expect(withFrom('/admin/publicar', 'portada')).toBe('/admin/publicar?desde=portada');
    expect(withFrom('/admin/x?a=1#y', 'eventos')).toBe('/admin/x?a=1&desde=eventos#y');
    expect(previewHref('portada')).toBe('/admin/vista-previa?desde=portada#hero-title');
    expect(previewHref('contacto')).toBe('/admin/vista-previa?desde=contacto#contacto');
    expect(previewHref('eventos')).toBe('/admin/vista-previa?desde=eventos#talleres');
    expect(previewHref('galeria')).toBe('/admin/vista-previa?desde=galeria#galeria');
    expect(previewHref('textos-galeria')).toBe('/admin/vista-previa?desde=textos-galeria#galeria');
    expect(previewHref('inicio')).toBe('/admin/vista-previa?desde=inicio');
    expect(previewHref('publicar')).toBe('/admin/vista-previa?desde=publicar');
  });

  it('el archivo no arma enlaces con lo que llega del pedido', () => {
    const src = read('src/lib/back-targets.ts');
    expect(src).toContain('Object.hasOwn(TARGETS');
    expect(src).not.toMatch(/decodeURI|new URL|location|redirect/);
  });
});

describe('cada pantalla enlaza con el origen correcto', () => {
  it('Portada -> Ver cómo queda -> "Volver a Portada" (y Publicar conserva el origen)', async () => {
    await dirty();
    const sec = await render(SectionPage, '/admin/textos/portada', { seccion: 'portada' });
    expect(sec).toContain('href="/admin/vista-previa?desde=portada#hero-title"');
    expect(sec).toContain('href="/admin/publicar?desde=portada"');
    const prev = await render(Preview, '/admin/vista-previa?desde=portada');
    expect(prev).toContain('<a href="/admin/textos/portada" class="btn btn-ghost pv-back">← Volver a Portada</a>');
    expect(prev).toContain('href="/admin/publicar?desde=portada"');
    const pub = await render(Publish, '/admin/publicar?desde=portada');
    expect(pub).toContain('<a href="/admin/textos/portada" class="btn btn-ghost">No, volver</a>');
    expect(pub).toContain('<a href="/admin/textos/portada" class="adm-back">← Volver</a>');
  });

  it('Contacto y cada otra sección vuelven a su propia sección', async () => {
    for (const s of SECTIONS) {
      const o = sectionOrigin(s.id);
      const sec = await render(SectionPage, `/admin/textos/${s.id}`, { seccion: s.id });
      expect(sec, s.id).toContain(`href="/admin/vista-previa?desde=${o}#${s.anchor}"`);
      const prev = await render(Preview, `/admin/vista-previa?desde=${o}`);
      expect(prev, s.id).toContain(`<a href="/admin/textos/${s.id}" class="btn btn-ghost pv-back">← Volver a `);
    }
  });

  it('Talleres y ferias -> vista previa en #talleres -> "Volver a Talleres y ferias"', async () => {
    const list = await render(EventsIndex, '/admin/eventos');
    expect(list).toContain('href="/admin/vista-previa?desde=eventos#talleres"');
    expect(list).toContain('href="/admin/eventos/nuevo?desde=eventos"');
    const prev = await render(Preview, '/admin/vista-previa?desde=eventos');
    expect(prev).toContain('<a href="/admin/eventos" class="btn btn-ghost pv-back">← Volver a Talleres y ferias</a>');
  });

  it('Fotos y videos -> vista previa en #galeria -> "Volver a Fotos y videos"', async () => {
    const list = await render(MediaIndex, '/admin/galeria');
    expect(list).toContain('href="/admin/vista-previa?desde=galeria#galeria"');
    const prev = await render(Preview, '/admin/vista-previa?desde=galeria');
    expect(prev).toContain('<a href="/admin/galeria" class="btn btn-ghost pv-back">← Volver a Fotos y videos</a>');
  });

  it('Cambiar un texto (lista de partes) conserva su origen', async () => {
    const html = await render(TextsHome, '/admin/textos');
    expect(html).toContain('href="/admin/vista-previa?desde=textos"');
    expect(await render(Preview, '/admin/vista-previa?desde=textos')).toContain('href="/admin/textos" class="btn btn-ghost pv-back">← Volver a Cambiar un texto</a>');
  });

  it('desde el Inicio: los accesos llevan ?desde=inicio y la vista previa vuelve al Inicio', async () => {
    await dirty();
    const home = await render(Home, '/admin');
    for (const href of ['/admin/galeria/nueva?desde=inicio', '/admin/eventos/nuevo?desde=inicio', '/admin/vista-previa?desde=inicio', '/admin/publicar?desde=inicio']) expect(home, href).toContain(`href="${href}"`);
    expect(await render(Preview, '/admin/vista-previa?desde=inicio')).toContain('<a href="/admin" class="btn btn-ghost pv-back">← Volver a Inicio</a>');
    expect(await render(Preview, '/admin/vista-previa')).toContain('<a href="/admin" class="btn btn-ghost pv-back">← Volver a Inicio</a>');
  });

  it('desde Publicar: "Ver cómo queda" vuelve a Publicar y "No, volver" va al origen', async () => {
    await dirty();
    const pub = await render(Publish, '/admin/publicar');
    expect(pub).toContain('href="/admin/vista-previa?desde=publicar"');
    expect(pub).toContain('<a href="/admin" class="btn btn-ghost">No, volver</a>');
    const prev = await render(Preview, '/admin/vista-previa?desde=publicar');
    expect(prev).toContain('<a href="/admin/publicar" class="btn btn-ghost pv-back">← Volver a Publicar</a>');
    const inicio = await render(Publish, '/admin/publicar?desde=inicio');
    expect(inicio).toContain('<a href="/admin" class="btn btn-ghost">No, volver</a>');
  });

  it('alta de taller y de foto: desde el Inicio vuelven al Inicio; sin origen, a su lista (arriba y abajo)', async () => {
    for (const [page, path, list] of [[NewEvent, '/admin/eventos/nuevo', '/admin/eventos'], [NewMedia, '/admin/galeria/nueva', '/admin/galeria']] as const) {
      const fromHome = await render(page, `${path}?desde=inicio`);
      expect(fromHome, path).toContain('<a href="/admin" class="adm-back">← Volver</a>');
      expect(fromHome, path).not.toContain(`href="${list}"`);
      const plain = await render(page, path);
      expect(plain, path).toContain(`<a href="${list}" class="adm-back">← Volver</a>`);
      for (const html of [fromHome, plain]) expect(html.match(/Volver sin guardar/g) ?? [], path).toHaveLength(html.includes('data-media-form') || html.includes('adm-form') ? 1 : 0);
    }
    expect(await render(NewEvent, '/admin/eventos/nuevo?desde=inicio')).toContain('<a href="/admin" class="btn btn-ghost">Volver sin guardar</a>');
  });

  it('un origen malicioso no cambia ningún destino', async () => {
    for (const bad of ['//evil.example', 'https%3A%2F%2Fevil.example', '..%2f..', 'javascript:alert(1)']) {
      for (const [page, path] of [[Preview, '/admin/vista-previa'], [Publish, '/admin/publicar']] as const) {
        await dirty();
        const html = await render(page, `${path}?desde=${bad}`);
        expect(html, `${path} ${bad}`).not.toContain('evil');
        expect(html, `${path} ${bad}`).not.toContain('javascript:');
        expect(html, `${path} ${bad}`).toMatch(/<a href="\/admin" class="btn btn-ghost[^"]*">(← Volver a Inicio|No, volver)<\/a>/);
      }
    }
  });
});

describe('barra de la vista previa', () => {
  const bar = read('src/components/PreviewBar.astro');
  const rule = (sel: string) => new RegExp(`${sel.replace(/[.[\]()*:]/g, '\\$&')} \\{([^}]*)\\}`).exec(bar)?.[1] ?? '';

  it('está presente en la vista previa con "Volver a ..." y "Publicar" (cuando hay cambios) en una sola fila', async () => {
    await dirty();
    const html = await render(Preview, '/admin/vista-previa?desde=eventos');
    const m = /<div class="pv-bar"[^>]*>([\s\S]*?)<\/div>/.exec(html)![1]!;
    expect(m.match(/<a /g)).toHaveLength(2);
    expect(m).toContain('← Volver a Talleres y ferias');
    expect(m).toContain('>Publicar<span class="pv-dot"');
    expect(html.indexOf('class="pv-bar"')).toBeLessThan(html.indexOf('class="site-header'));
    await t.pg.exec('TRUNCATE site_texts, events, media; UPDATE site_state SET dirty = false');
    const clean = await render(Preview, '/admin/vista-previa?desde=eventos');
    expect(/<div class="pv-bar"[^>]*>([\s\S]*?)<\/div>/.exec(clean)![1]!.match(/<a /g)).toHaveLength(1);
  });

  it('es fija arriba en todos los tamaños, con botones de 56 px y sin scroll suave que la haga volar', () => {
    expect(rule('.pv-bar')).toMatch(/position: sticky; top: 0;/);
    expect(rule('.pv-bar')).toContain('z-index: 100');
    expect(rule('.pv-bar .btn')).toContain('min-height: 56px');
    expect(rule('.pv-bar .btn')).toContain('font-size: 1.25rem');
    expect(bar).not.toMatch(/@media[^{]*\{[^}]*\.pv-bar \{[^}]*position/); // sin condiciones de tamaño
    expect(bar).not.toMatch(/min-height:\s*40rem|min-width:\s*40rem/);
    expect(rule('html:has(.pv-bar)')).toContain('scroll-behavior: auto');
    expect(rule('html:has(.pv-bar)')).toMatch(/scroll-padding-top: calc\(/);
  });

  it('sin estilos ni scripts inline en la barra', async () => {
    await dirty();
    const html = await render(Preview, '/admin/vista-previa?desde=portada');
    const barHtml = /<div class="pv-bar"[\s\S]*?<\/p>/.exec(html)![0];
    expect(barHtml).not.toMatch(/\sstyle=|<style|<script|\sonclick=/);
  });
});

describe('cartel "¿Publicamos los cambios?" no queda trabado', () => {
  it('el formulario del cartel no usa data-once (lo frena el token de un solo uso)', async () => {
    await dirty();
    for (const [page, path, params] of [[SectionPage, '/admin/textos/portada', { seccion: 'portada' }], [Preview, '/admin/vista-previa', {}], [Home, '/admin', {}]] as const) {
      const html = await render(page, path, params);
      const modal = /<dialog[\s\S]*?<\/dialog>/.exec(html)![0];
      expect(modal, path).toContain('name="form_token"');
      expect(modal, path).not.toContain('data-once');
    }
  });

  it('admin.js rehabilita los botones al volver a la página (pageshow) y el cartel no depende de ese archivo', () => {
    const js = read('public/admin.js');
    expect(js).toMatch(/addEventListener\('pageshow'[\s\S]*disabled = false/);
    expect(read('src/components/PublishModal.astro')).not.toMatch(/<form[^>]*data-once/);
    expect(read('public/admin-publish.js')).not.toMatch(/disabled\s*=\s*true/);
  });
});

describe('guías actualizadas', () => {
  it('Ayuda explica el modelo final: los textos se guardan solos y se publican con "Publicar"', async () => {
    const html = await render(Help, '/admin/ayuda');
    expect(html).not.toContain('Guardar este texto');
    expect(html).toContain('Tocá el texto y escribilo. Se guarda solo.');
    expect(html).toContain('Tocá &quot;Listo&quot;. Tus clientas lo ven cuando tocás &quot;Publicar&quot;');
    expect(html).not.toContain('En el inicio, tocá &quot;Publicar en la página&quot;');
    expect(html).toContain('Tocá &quot;Publicar&quot;, el botón de arriba');
  });

  it('el cartel de ayuda habla del botón Publicar de arriba, no de uno que aparece a veces', async () => {
    const html = await render(Home, '/admin');
    expect(html).toContain('Tocá Publicar, arriba. Tus clientas lo ven en unos minutos.');
    expect(html).not.toContain('que aparece en el inicio');
    expect(html).not.toContain('tocá Guardar.');
  });
});
