// Un texto por pantalla (tanda 2A): `/admin/textos/<seccion>/<campo>`.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultText, fieldSlug, getField, parseFieldSlug, screenOf, screensOf, SECTIONS, TEXT_FIELDS } from '../src/lib/editable-texts';
import { guard, type GuardContext } from '../src/lib/guard';
import { createSession } from '../src/lib/session';
import { loadTexts, savePair, saveText } from '../src/lib/texts-repo';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import Field from '../src/pages/admin/textos/[seccion]/[campo].astro';
import Section from '../src/pages/admin/textos/[seccion].astro';
import { POST as saveEndpoint } from '../src/pages/api/admin/textos/index';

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
const row = async (key: string) => (await loadTexts(t.db)).get(key);
/** Deja el texto como "publicado" (lo que ve el público). */
const publishNow = (key: string) => t.pg.exec(`UPDATE site_texts SET published = draft, draft = NULL, has_draft = false WHERE key = '${key}'`);

async function page(seccion: string, campo: string, o: { cookie?: string; query?: string; locals?: object } = {}) {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const res = await c.renderToResponse(Field as never, {
    request: new Request(`${ORIGIN}/admin/textos/${seccion}/${campo}${o.query ?? ''}`, o.cookie ? { headers: { cookie: o.cookie } } : undefined),
    locals: o.locals ?? { user }, params: { seccion, campo },
  } as never);
  return { res, html: await res.text() };
}
async function post(form: Record<string, string> | null, locals: object = { user }) {
  const url = new URL(`${ORIGIN}/api/admin/textos`);
  const headers: Record<string, string> = { origin: ORIGIN };
  if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
  const jar = fakeJar();
  const res = await saveEndpoint({ request: new Request(url, { method: 'POST', headers, body: form ? new URLSearchParams(form).toString() : undefined }), url, params: {}, locals, cookies: jar.jar } as never);
  return { res, jar };
}
const loc = (r: { res: Response }) => r.res.headers.get('Location');

describe('direcciones de los textos (lista blanca)', () => {
  it('cada texto tiene una dirección única, en minúsculas y sin puntos; la frase destacada no tiene pantalla propia', () => {
    const slugs = TEXT_FIELDS.map(fieldSlug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) expect(s).toMatch(/^[a-z0-9-]+$/);
    for (const s of SECTIONS) for (const f of screensOf(s.id)) expect(parseFieldSlug(s.id, fieldSlug(f))).toEqual(f);
    expect(screensOf('portada').map((f) => f.key)).not.toContain('hero.highlight');
    expect(screenOf(getField('hero.highlight')!).key).toBe('hero.title');
    expect(fieldSlug(getField('hero.secondaryCta')!)).toBe('hero-secondarycta');
  });

  it('un texto de otra sección, mayúsculas, puntos o claves raras no se resuelven', () => {
    for (const v of ['what-heading', 'HERO-TITLE', 'hero.title', 'hero_title', '', 'hero-title ', '__proto__', 'constructor', 'toString', '..', '%2f', 'hero-title%2f', null, undefined, 5]) {
      expect(parseFieldSlug('portada', v), String(v)).toBeNull();
    }
  });

  it('la página responde 404 amable (sin tocar la base) para todo lo que no está en la lista', async () => {
    h.db = null; // si tocara la base, fallaría distinto de 404
    try {
      for (const [s, c] of [['portada', 'nope'], ['portada', 'what-heading'], ['PORTADA', 'hero-title'], ['portada', 'HERO-TITLE'], ['portada', 'hero.title'], ['..', 'hero-title'], ['portada', '..'], ['%2f', 'x'], ['portada', 'hero-title%2f'], ['portada', '__proto__'], ['nope', 'hero-title'], ['portada', '']]) {
        const { res, html } = await page(s!, c!);
        expect(res.status, `${s}/${c}`).toBe(404);
        expect(html).toContain('No encontramos ese texto');
        expect(html).toContain('Volver a Cambiar un texto');
      }
    } finally { h.db = t.db; }
  });

  it('sin sesión redirige al login', async () => {
    const { res } = await page('portada', 'hero-title', { locals: {} });
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/api/auth/login');
  });

  it('la dirección de la frase destacada lleva a la pantalla del título', async () => {
    const { res } = await page('portada', 'hero-highlight');
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/admin/textos/portada/hero-title');
  });

  it('el guard rechaza con 400 los rastros de evasión bajo /admin/textos y deja pasar la dirección buena', async () => {
    const now = new Date('2026-12-13T12:00:00Z');
    const s = await createSession(t.db, A, now);
    const run = async (p: string) => {
      const url = new URL(ORIGIN + p);
      const ctx: GuardContext = { request: new Request(url), url, routePattern: '/admin/textos/[seccion]/[campo]', cookies: fakeJar({ '__Host-session': s.token }).jar, locals: {} };
      const next = vi.fn(async () => new Response('ok'));
      return { res: await guard(ctx, { db: t.db, env: { ADMIN_EMAILS: A }, now: () => now }, next), next };
    };
    for (const p of ['/admin/textos/portada/hero%2ftitle', '/admin/textos/portada%2fhero-title', '/admin/textos/portada/hero-title%25', '/admin/textos/portada/hero-title%5c']) {
      const r = await run(p);
      expect([p, r.res.status]).toEqual([p, 400]);
      expect(r.next).not.toHaveBeenCalled();
    }
    expect((await run('/admin/textos/portada/hero-title')).next).toHaveBeenCalledOnce();
  });
});

describe('la pantalla de un texto', () => {
  it('sin cambios: título "Texto N de M", Volver a la sección y solo "Así está hoy" con el texto de siempre', async () => {
    const { res, html } = await page('portada', 'hero-subtitle');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(html).toContain('<h1>Texto 3 de 5</h1>');
    expect(html).toContain('<a href="/admin/textos/portada" class="adm-back">← Volver</a>');
    expect(html).toContain('Así está hoy en la página');
    expect(html).toContain(defaultText('hero.subtitle'));
    expect(html).not.toContain('Tu cambio, todavía no se ve');
    expect(html).toContain('Guardar este texto');
    expect(html).toContain('Guardar y pasar al siguiente');
    expect(html).toContain('Por ejemplo:');
    expect(html).toContain('href="/admin/vista-previa#hero-title"'); // Section.anchor
    expect(html).toContain('Ver la página completa'); // en la tarjeta "Así se va a ver"
    expect(html).not.toContain('adm-danger'); // nada para deshacer
  });

  it('con un borrador: "hoy" muestra lo publicado y, aparte, "Tu cambio, todavía no se ve"; el campo trae el borrador', async () => {
    await saveText(t.db, A, 'hero.subtitle', 'Versión publicada');
    await publishNow('hero.subtitle');
    await saveText(t.db, A, 'hero.subtitle', 'Versión en borrador');
    const { html } = await page('portada', 'hero-subtitle');
    const today = /<section[^>]*aria-labelledby="hoy"[\s\S]*?<\/section>/.exec(html)![0];
    const draft = /<section[^>]*aria-labelledby="tu-cambio"[\s\S]*?<\/section>/.exec(html)![0];
    expect(today).toContain('Versión publicada');
    expect(today).not.toContain('Versión en borrador');
    expect(draft).toContain('Versión en borrador');
    expect(html).toMatch(/<textarea[^>]*>Versión en borrador<\/textarea>/);
    expect(html).toContain('Descartar lo que cambié');
    expect(html).toContain('Dejar el texto de siempre');
  });

  it('con un texto publicado y sin borrador: "hoy" muestra el publicado y no hay tarjeta de cambio', async () => {
    await saveText(t.db, A, 'hero.cta', 'Hablemos');
    await publishNow('hero.cta');
    const { html } = await page('portada', 'hero-cta');
    expect(/aria-labelledby="hoy"[\s\S]*?<\/section>/.exec(html)![0]).toContain('Hablemos');
    expect(html).not.toContain('Tu cambio, todavía no se ve');
    expect(html).toContain('Dejar el texto de siempre');
    expect(html).not.toContain('Descartar lo que cambié');
  });

  it('un borrador que vuelve al texto de siempre sobre uno publicado se ve como cambio pendiente', async () => {
    await saveText(t.db, A, 'hero.cta', 'Hablemos');
    await publishNow('hero.cta');
    await t.pg.exec(`UPDATE site_texts SET has_draft = true, draft = NULL WHERE key = 'hero.cta'`);
    const { html } = await page('portada', 'hero-cta');
    expect(/aria-labelledby="hoy"[\s\S]*?<\/section>/.exec(html)![0]).toContain('Hablemos');
    expect(/aria-labelledby="tu-cambio"[\s\S]*?<\/section>/.exec(html)![0]).toContain(defaultText('hero.cta'));
  });

  it('cada texto de cada sección se puede abrir (200) y la numeración recorre la sección', async () => {
    for (const s of SECTIONS) {
      const all = screensOf(s.id);
      for (const [i, f] of all.entries()) {
        const { res, html } = await page(s.id, fieldSlug(f));
        expect(res.status, `${s.id}/${fieldSlug(f)}`).toBe(200);
        expect(html).toContain(`<h1>Texto ${i + 1} de ${all.length}</h1>`);
      }
    }
  });

  it('contador de letras calculado en el servidor (sin JS) y listo para actualizarse en vivo con JS', async () => {
    const { html } = await page('portada', 'hero-subtitle');
    const len = [...defaultText('hero.subtitle')].length;
    expect(html).toContain(`Te quedan ${300 - len} letras.`);
    expect(html).toContain('maxlength="300"');
    const id = /data-count="([^"]+)"/.exec(html)![1]!;
    expect(html).toMatch(new RegExp(`<span id="${id}">Te quedan`));
    const js = readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8');
    expect(js).toContain("getAttribute('data-count')");
    expect(js).toContain('getElementById');
    expect(js).toContain("'input'");
    expect(html).not.toMatch(/\sstyle=|<style|onclick=|oninput=/);
    expect(html.match(/<script\b[^>]*>/g)?.sort()).toEqual(['<script src="/admin-live.js" defer>', '<script src="/admin.js" defer>']);
  });

  it('el contador usa singular ("1 letra") y avisa cuando se pasó (tras un envío con error)', async () => {
    const f = getField('hero.cta')!; // 40 letras
    const { jar } = await post({ key: f.key, accion: 'guardar', value: 'x'.repeat(41) });
    const cookie = `__Host-flash=${jar.sets[0]!.value}`;
    const r = await page('portada', 'hero-cta', { cookie });
    expect(r.res.status).toBe(422);
    expect(r.html).toContain('Se pasó por 1 letra. Sacá un poco y listo.');
    expect(r.html).toContain('aria-invalid="true"');
    expect(await row('hero.cta')).toBeUndefined();
    await saveText(t.db, A, 'hero.cta', 'x'.repeat(39));
    expect((await page('portada', 'hero-cta')).html).toContain('Te quedan 1 letra.');
    await saveText(t.db, A, 'hero.cta', 'x'.repeat(40));
    expect((await page('portada', 'hero-cta')).html).toContain('Llegaste al máximo de letras.');
  });

  it('lo escrito con HTML se escapa al volver a mostrarse', async () => {
    const { jar } = await post({ key: 'hero.subtitle', accion: 'guardar', value: '<img src=x onerror=1>' });
    const { html } = await page('portada', 'hero-subtitle', { cookie: `__Host-flash=${jar.sets[0]!.value}` });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });

  it('avisos de resultado con "Seguir con el siguiente texto", "Ver cómo queda" y "Publicar en la página"', async () => {
    const { html } = await page('portada', 'hero-eyebrow', { query: '?ok=guardado' });
    expect(html).toContain('Listo, guardaste el texto');
    expect(html).toMatch(/<a href="\/admin\/textos\/portada\/hero-title" class="btn btn-ghost">Seguir con el siguiente texto<\/a>/);
    expect(html).toContain('<a href="/admin/vista-previa#hero-title" class="btn btn-ghost">Ver cómo queda</a>');
    expect(html).toContain('<a href="/admin/publicar" class="btn btn-primary" data-publish-open>Publicar en la página</a>');
    // el último texto de la sección vuelve a la lista
    const last = await page('portada', 'hero-secondarycta', { query: '?ok=guardado' });
    expect(last.html).toContain('Volver a la lista');
    // un ?ok= inventado no muestra nada
    expect((await page('portada', 'hero-eyebrow', { query: '?ok=<b>hola</b>' })).html).not.toContain('adm-note"');
  });
});

describe('guardar un texto', () => {
  it('"Guardar este texto" vuelve a la misma pantalla con el aviso y deja un borrador', async () => {
    const r = await post({ key: 'hero.subtitle', accion: 'guardar', value: 'Hola desde el panel' });
    expect(r.res.status).toBe(303);
    expect(loc(r)).toBe('/admin/textos/portada/hero-subtitle?ok=guardado');
    expect(r.res.headers.get('Cache-Control')).toBe('no-store');
    expect((await row('hero.subtitle'))!.draft).toBe('Hola desde el panel');
    expect((await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty).toBe(true);
    // sin cambios
    expect(loc(await post({ key: 'hero.subtitle', accion: 'guardar', value: 'Hola desde el panel' }))).toBe('/admin/textos/portada/hero-subtitle?ok=sin_cambios');
  });

  it('"Guardar y pasar al siguiente" va al próximo texto de la sección y, en el último, a la lista', async () => {
    expect(loc(await post({ key: 'hero.eyebrow', accion: 'siguiente', value: 'Arte y plantas' }))).toBe('/admin/textos/portada/hero-title?ok=anterior');
    expect((await row('hero.eyebrow'))!.draft).toBe('Arte y plantas');
    // sin cambios: pasa igual, sin avisar de nada
    expect(loc(await post({ key: 'hero.eyebrow', accion: 'siguiente', value: 'Arte y plantas' }))).toBe('/admin/textos/portada/hero-title');
    // el título pasa al subtítulo (la palabra en verde no cuenta como pantalla)
    expect(loc(await post({ key: 'hero.title', accion: 'siguiente', value: defaultText('hero.title'), highlight: defaultText('hero.highlight') }))).toBe('/admin/textos/portada/hero-subtitle');
    expect(loc(await post({ key: 'hero.secondaryCta', accion: 'siguiente', value: 'Ver los talleres' }))).toBe('/admin/textos/portada?ok=guardado');
  });

  it('cada pantalla guarda solo su texto: lo escrito en otros no se pierde', async () => {
    await post({ key: 'hero.subtitle', accion: 'guardar', value: 'Subtítulo A' });
    await post({ key: 'hero.cta', accion: 'guardar', value: 'Botón B' });
    await post({ key: 'hero.subtitle', accion: 'guardar', value: 'Subtítulo A2' });
    expect((await row('hero.subtitle'))!.draft).toBe('Subtítulo A2');
    expect((await row('hero.cta'))!.draft).toBe('Botón B');
  });

  it('error de validación: no escribe, vuelve a la misma pantalla y deja el aviso en la cookie de un solo uso', async () => {
    const r = await post({ key: 'hero.subtitle', accion: 'siguiente', value: '<b>x</b>' });
    expect(loc(r)).toBe('/admin/textos/portada/hero-subtitle');
    expect(r.jar.sets[0]).toMatchObject({ name: '__Host-flash', options: { httpOnly: true } });
    expect(await row('hero.subtitle')).toBeUndefined();
    const { jar } = await post({ key: 'hero.subtitle', accion: 'guardar', value: '   ' });
    const ok = await page('portada', 'hero-subtitle', { cookie: `__Host-flash=${jar.sets[0]!.value}` });
    expect(ok.html).toContain('No puede quedar vacío');
  });

  it('claves fuera de la lista blanca y acciones raras: 400; sin usuario: 401', async () => {
    for (const key of ['brand.name', 'whatsapp.messages.hero', '../admin', 'hero.title%2f', 'hero.__proto__', '', 'HERO.TITLE']) {
      expect((await post({ key, accion: 'guardar', value: 'x' })).res.status, key).toBe(400);
    }
    for (const accion of ['', 'borrar', 'GUARDAR', 'siguiente ']) expect((await post({ key: 'hero.cta', accion, value: 'x' })).res.status, accion).toBe(400);
    expect((await post(null)).res.status).toBe(400);
    expect((await post({ key: 'hero.cta', accion: 'guardar', value: 'x' }, {})).res.status).toBe(401);
    expect(await row('hero.cta')).toBeUndefined();
  });

  it('"Dejar el texto de siempre" y "Descartar lo que cambié" vuelven a la misma pantalla', async () => {
    await saveText(t.db, A, 'what.heading', 'Otro');
    expect(loc(await post({ key: 'what.heading', accion: 'original', value: '' }))).toBe('/admin/textos/que-hacemos/what-heading?ok=original');
    expect(loc(await post({ key: 'what.heading', accion: 'descartar' }))).toBe('/admin/textos/que-hacemos/what-heading?ok=sin_cambios');
    await saveText(t.db, A, 'what.heading', 'Otro más');
    expect(loc(await post({ key: 'what.heading', accion: 'descartar' }))).toBe('/admin/textos/que-hacemos/what-heading?ok=descartado');
  });
});

describe('título y palabra en verde (juntos)', () => {
  const title = defaultText('hero.title');
  const hi = defaultText('hero.highlight');

  it('la pantalla del título trae "Cambiar la palabra en verde (opcional)" con su propio contador y la palabra actual', async () => {
    const { html } = await page('portada', 'hero-title');
    expect(html).toContain('Cambiar la palabra en verde (opcional)');
    expect(html).toContain('name="highlight"');
    expect(html).toContain(`Palabra en verde: <strong>${hi}</strong>`);
    const ids = [...html.matchAll(/data-count="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(2); // un contador por campo
    for (const id of ids) expect(html).toContain(`<span id="${id}">`);
    expect((await page('portada', 'hero-subtitle')).html).not.toContain('palabra en verde');
  });

  it('guarda las dos juntas con un título y una palabra nuevos que no calzarían con los viejos', async () => {
    const r = await post({ key: 'hero.title', accion: 'guardar', value: 'Plantas con mucho cariño', highlight: 'mucho cariño' });
    expect(loc(r)).toBe('/admin/textos/portada/hero-title?ok=guardado');
    expect((await row('hero.title'))!.draft).toBe('Plantas con mucho cariño');
    expect((await row('hero.highlight'))!.draft).toBe('mucho cariño');
    const { html } = await page('portada', 'hero-title');
    expect(/aria-labelledby="tu-cambio"[\s\S]*?<\/section>/.exec(html)![0]).toContain('mucho cariño');
    expect(/aria-labelledby="hoy"[\s\S]*?<\/section>/.exec(html)![0]).toContain(title);
  });

  it('si la palabra no está dentro del título no se escribe nada y el error queda en el campo de la palabra', async () => {
    const r = await post({ key: 'hero.title', accion: 'guardar', value: 'Un título sin esa palabra', highlight: hi });
    expect(loc(r)).toBe('/admin/textos/portada/hero-title');
    expect(await row('hero.title')).toBeUndefined();
    expect(await row('hero.highlight')).toBeUndefined();
    const { html } = await page('portada', 'hero-title', { cookie: `__Host-flash=${r.jar.sets[0]!.value}` });
    expect(html).toContain('La palabra en verde tiene que estar escrita igual dentro del título');
    expect(html).toContain('Un título sin esa palabra');
    expect(html).not.toMatch(/frase destacada/i);
  });

  it('un error de largo en cada campo se informa en su campo', async () => {
    const r = await savePair(t.db, A, 'x'.repeat(101), 'y'.repeat(61));
    expect(r).toMatchObject({ ok: false, errors: { title: expect.stringContaining('Se pasó por 1 letra'), highlight: expect.stringContaining('Se pasó por 1 letra') } });
    expect((await savePair(t.db, A, '', hi))).toMatchObject({ ok: false, errors: { title: expect.stringContaining('vacío') } });
  });

  it('cambiar solo el título deja la palabra como estaba; sin cambios no escribe ni ensucia', async () => {
    expect(await savePair(t.db, A, title, hi)).toEqual({ ok: true, changed: false });
    expect(await row('hero.title')).toBeUndefined();
    await savePair(t.db, A, `${title} y más`, hi);
    expect((await row('hero.title'))!.draft).toBe(`${title} y más`);
    expect(await row('hero.highlight')).toBeUndefined();
  });

  it('si otra persona cambió el título mientras tanto (rev), no pisa y avisa', async () => {
    // `savePair` lee las filas y escribe con el rev leído: forzamos el cambio entre las dos cosas con una sentencia previa
    const real = t.db.query.bind(t.db);
    let bumped = false;
    const db = { query: async (sql: string, params?: unknown[]) => {
      if (!bumped && sql.includes('INSERT INTO site_texts')) { bumped = true; await real(`INSERT INTO site_texts (key, draft, has_draft, updated_by) VALUES ('hero.title', to_jsonb('Otro título'::text), true, 'otra@example.com') ON CONFLICT (key) DO UPDATE SET rev = site_texts.rev + 1`); }
      return real(sql, params);
    } } as never;
    const r = await savePair(db, A, 'Plantas con mucho cariño', 'mucho cariño');
    expect(r).toMatchObject({ ok: false, errors: { title: expect.stringContaining('Otra persona') } });
    expect(await row('hero.highlight')).toBeUndefined();
  });

  it('"Dejar el texto de siempre" y "Descartar" se aplican al par entero', async () => {
    await post({ key: 'hero.title', accion: 'guardar', value: 'Plantas con mucho cariño', highlight: 'mucho cariño' });
    expect(loc(await post({ key: 'hero.title', accion: 'descartar' }))).toBe('/admin/textos/portada/hero-title?ok=descartado');
    expect((await row('hero.title'))!.has_draft).toBe(false);
    expect((await row('hero.highlight'))!.has_draft).toBe(false);
    await post({ key: 'hero.highlight', accion: 'original' });
  });

  it('el listado de la sección marca el título como cambiado si cambió la palabra en verde', async () => {
    await savePair(t.db, A, title, hi.slice(0, 4));
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const html = await (await c.renderToResponse(Section as never, { request: new Request('http://localhost:4321/admin/textos/portada'), locals: { user }, params: { seccion: 'portada' } } as never)).text();
    const card = /<li class="paper adm-card">(?:(?!<\/li>)[\s\S])*Título principal de la portada[\s\S]*?<\/li>/.exec(html)![0];
    expect(card).toContain('Cambiado, todavía no se ve');
  });
});
