// Guardado solo (sin botón Guardar): el endpoint JSON de los textos, "volver a como está en la página" y el aviso de las listas junto al
// ítem. El script del navegador se prueba en admin-editor-script.test.ts.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guard, MUTATION_LIMIT, type GuardContext } from '../src/lib/guard';
import { createSession } from '../src/lib/session';
import { loadTexts, saveText } from '../src/lib/texts-repo';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import SectionPage from '../src/pages/admin/textos/[seccion].astro';
import { POST as textos } from '../src/pages/api/admin/textos/index';
import { POST as items } from '../src/pages/api/admin/textos/items';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec(`TRUNCATE site_texts, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false, last_change_at = NULL, last_publish_at = NULL`); });

const ORIGIN = 'https://visanvi.example';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };
const tok = () => randomBytes(18).toString('base64url'); // como lo arma el navegador: 24 letras
const rows = async () => loadTexts(t.db);
const dirty = async () => (await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty;

async function send(form: Record<string, string>, o: { accept?: string | null; user?: boolean } = {}) {
  const url = new URL(`${ORIGIN}/api/admin/textos`);
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN };
  if (o.accept !== null) headers.accept = o.accept ?? 'application/json';
  const jar = fakeJar();
  const res = await textos({ request: new Request(url, { method: 'POST', headers, body: new URLSearchParams(form).toString() }), url, params: {}, locals: o.user === false ? {} : { user }, cookies: jar.jar } as never);
  return { res, jar, body: res.headers.get('content-type')?.includes('json') ? await res.clone().json() : null };
}
const save = (vals: Record<string, string>, revs: Record<string, number> = {}, token = tok(), seccion = 'portada') => {
  const f: Record<string, string> = { modo: 'guardar-seccion', seccion, form_token: token };
  for (const [k, v] of Object.entries(vals)) { f[`v.${k}`] = v; f[`rev.${k}`] = String(revs[k] ?? 0); }
  return f;
};

describe('POST /api/admin/textos con Accept: application/json', () => {
  it('guarda sin redirigir y devuelve las versiones nuevas y si hay algo para publicar', async () => {
    const { res, body } = await send(save({ 'hero.subtitle': ' Un subtítulo guardado solo ' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(body).toEqual({ ok: true, revs: { 'hero.subtitle': 1 }, dirty: true, saved: ['hero.subtitle'] });
    expect((await rows()).get('hero.subtitle')).toMatchObject({ draft: 'Un subtítulo guardado solo', has_draft: true, published: null, rev: 1 });
    expect(await dirty()).toBe(true);
    const audit = await t.db.query<{ action: string; entity_id: string }>('SELECT action, entity_id FROM audit_log');
    expect(audit).toEqual([{ action: 'text_update', entity_id: 'hero.subtitle' }]);
  });

  it('sin el encabezado JSON sigue siendo el formulario de siempre (redirect), por compatibilidad', async () => {
    const { res } = await send(save({ 'hero.cta': 'Hola' }), { accept: 'text/html' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/admin/textos/portada?ok=seccion');
  });

  it('varios textos juntos (todo o nada): con uno inválido es 400 con el error de ese texto y no se guarda ninguno', async () => {
    const { res, body } = await send(save({ 'hero.subtitle': 'Está bien', 'hero.cta': '<b>x</b>', 'hero.eyebrow': 'x'.repeat(80) }));
    expect(res.status).toBe(400);
    expect(body.ok).toBe(false);
    expect(Object.keys(body.errors).sort()).toEqual(['hero.cta', 'hero.eyebrow']);
    expect(body.errors['hero.eyebrow']).toContain('Se pasó por 20 letras');
    expect(await t.db.query('SELECT 1 FROM site_texts')).toEqual([]);
    expect(await t.db.query('SELECT 1 FROM form_tokens')).toEqual([]); // el código no se gastó: se corrige y se reintenta
    expect(await dirty()).toBe(false);
  });

  it('conflicto (otra persona cambió ese texto): 409 con lo último que hay y su versión; no se guarda nada', async () => {
    await saveText(t.db, 'otra@example.com', 'hero.cta', 'El de otra persona');
    const { res, body } = await send(save({ 'hero.subtitle': 'Mío', 'hero.cta': 'Mi botón' }));
    expect(res.status).toBe(409);
    expect(body).toMatchObject({ ok: false, errors: { 'hero.cta': expect.stringContaining('Otra persona cambió') }, conflict: { 'hero.cta': { value: 'El de otra persona', rev: 1 } } });
    expect(body.errors).not.toHaveProperty('hero.subtitle');
    expect((await rows()).has('hero.subtitle')).toBe(false);
  });

  it('un reintento tras un corte de internet NO es un conflicto: si el borrador ya es igual a lo enviado, responde ok con la versión actual', async () => {
    const first = await send(save({ 'hero.subtitle': 'Llegó una vez' }));
    expect(first.body.revs).toEqual({ 'hero.subtitle': 1 });
    // el celular no vio la respuesta y reintenta con la versión vieja y un código nuevo
    const retry = await send(save({ 'hero.subtitle': 'Llegó una vez' }));
    expect(retry.res.status).toBe(200);
    expect(retry.body).toMatchObject({ ok: true, revs: { 'hero.subtitle': 1 }, saved: [] });
    expect((await rows()).get('hero.subtitle')!.rev).toBe(1); // no se escribió dos veces
    expect(await t.db.query('SELECT 1 FROM audit_log')).toHaveLength(1);
    // con el mismo código también
    const token = tok();
    await send(save({ 'hero.cta': 'Uno' }, {}, token));
    const same = await send(save({ 'hero.cta': 'Uno' }, {}, token));
    expect(same.res.status).toBe(200);
    expect(same.body).toMatchObject({ ok: true, revs: { 'hero.cta': 1 } });
    // pero un valor distinto con la versión vieja sigue siendo conflicto
    const stale = await send(save({ 'hero.cta': 'Dos' }));
    expect(stale.res.status).toBe(409);
    expect((await rows()).get('hero.cta')!.draft).toBe('Uno');
  });

  it('el código es de un solo uso: repetido con otro texto no guarda de nuevo', async () => {
    const token = tok();
    expect((await send(save({ 'hero.cta': 'Uno' }, {}, token))).res.status).toBe(200);
    const again = await send(save({ 'hero.cta': 'Dos' }, { 'hero.cta': 1 }, token));
    expect(again.res.status).toBe(200);
    expect((await rows()).get('hero.cta')!.draft).toBe('Uno');
    expect((await rows()).get('hero.cta')!.rev).toBe(1);
    // códigos mal armados son 400
    for (const bad of ['corto', '', 'con espacios y mas de veinte letras', 'a'.repeat(65)]) expect((await send(save({ 'hero.cta': 'x' }, {}, bad))).res.status, bad).toBe(400);
  });

  it('el par título / palabra en verde viaja junto: se valida junto y devuelve las dos versiones', async () => {
    const bad = await send(save({ 'hero.title': 'Plantas con alma', 'hero.highlight': 'inventada' }));
    expect(bad.res.status).toBe(400);
    expect(bad.body.errors['hero.highlight']).toContain('escrita igual dentro del título');
    expect(await t.db.query('SELECT 1 FROM site_texts')).toEqual([]);
    const good = await send(save({ 'hero.title': 'Plantas con alma', 'hero.highlight': 'con alma' }));
    expect(good.body).toMatchObject({ ok: true, revs: { 'hero.title': 1, 'hero.highlight': 1 } });
    // la palabra sola, con la versión vieja del título, no pasa si el título cambió de verdad
    await saveText(t.db, 'otra@example.com', 'hero.title', 'Plantas con alma y color');
    const stale = await send(save({ 'hero.title': 'Plantas con alma', 'hero.highlight': 'alma' }, { 'hero.title': 1, 'hero.highlight': 1 }));
    expect(stale.res.status).toBe(409);
    expect(stale.body.conflict).toHaveProperty(['hero.title', 'value'], 'Plantas con alma y color');
    expect(stale.body.conflict).toHaveProperty('hero.highlight'); // se trae el par entero
  });

  it('claves fuera de la lista blanca y pedidos mal armados son 400 en JSON y no escriben nada', async () => {
    for (const bad of [save({ 'brand.name': 'Otro' }), save({ 'hero.cta': 'x', 'whatsapp.messages.hero': 'x' }), save({ 'hero.cta': 'x' }, {}, tok(), 'otra'), { ...save({ 'hero.cta': 'x' }), 'rev.hero.cta': 'x' }, { modo: 'guardar-seccion', seccion: 'portada', form_token: tok() }, { modo: 'otro' }]) {
      const r = await send(bad);
      expect(r.res.status, JSON.stringify(Object.keys(bad))).toBe(400);
      expect(r.res.headers.get('content-type')).toContain('application/json');
      expect(r.body).toMatchObject({ ok: false });
    }
    expect(await t.db.query('SELECT 1 FROM site_texts')).toEqual([]);
  });

  it('sin sesión: 401 en JSON con un mensaje amable y a dónde entrar (no una página)', async () => {
    const { res, body } = await send(save({ 'hero.cta': 'x' }), { user: false });
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(body).toEqual({ error: 'unauthorized', message: 'Tu sesión se cerró. Entrá de nuevo para seguir.', login: '/api/auth/login' });
  });
});

describe('el guard con el endpoint JSON: Origin, sesión vencida y límite', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  async function run(o: { token?: string; origin?: string | null }) {
    const url = new URL(`${ORIGIN}/api/admin/textos`);
    const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' };
    if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
    const next = vi.fn(async () => new Response('{}', { status: 200 }));
    const ctx: GuardContext = { request: new Request(url, { method: 'POST', headers, body: 'x=1' }), url, routePattern: '/api/admin/textos', cookies: fakeJar(o.token ? { '__Host-session': o.token } : {}).jar, locals: {} };
    return { response: await guard(ctx, { db: t.db, env: { ADMIN_EMAILS: A }, now: () => now }, next), next };
  }

  it('Origin ausente o cruzado: 403 en JSON; sesión vencida: 401 en JSON con mensaje', async () => {
    const s = await createSession(t.db, A, now);
    for (const origin of ['https://evil.example', 'null', null]) {
      const r = await run({ token: s.token, origin });
      expect([String(origin), r.response.status]).toEqual([String(origin), 403]);
      expect(r.response.headers.get('content-type')).toContain('application/json');
      expect(r.next).not.toHaveBeenCalled();
    }
    const gone = await run({ token: 'sesion-que-no-existe' });
    expect(gone.response.status).toBe(401);
    expect(await gone.response.json()).toMatchObject({ error: 'unauthorized', message: expect.stringContaining('sesión se cerró'), login: '/api/auth/login' });
  });

  it('rate limit: pasados los pedidos por minuto responde 429 en JSON con Retry-After', async () => {
    const s = await createSession(t.db, A, now);
    for (let i = 0; i < MUTATION_LIMIT; i++) expect((await run({ token: s.token })).response.status).toBe(200);
    const blocked = await run({ token: s.token });
    expect(blocked.response.status).toBe(429);
    expect(blocked.response.headers.get('content-type')).toContain('application/json');
    expect(Number(blocked.response.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('accion=descartar-seccion', () => {
  const discard = (seccion: string, extra: Record<string, string> = {}) => send({ accion: 'descartar-seccion', seccion, ...extra }, { accept: 'text/html' });

  it('los textos sueltos de la parte vuelven a lo publicado (o al original), con auditoría y dirty; el par título / verde se descarta junto', async () => {
    await send(save({ 'hero.title': 'Plantas con alma', 'hero.highlight': 'con alma', 'hero.cta': 'Escribinos ya', 'hero.subtitle': 'Sub nuevo' }));
    await send(save({ 'contact.heading': 'Charlemos' }, {}, tok(), 'contacto'));
    await t.pg.exec(`UPDATE site_texts SET published = to_jsonb('Publicado antes'::text) WHERE key = 'hero.cta'; UPDATE site_state SET dirty = false`);
    await t.pg.exec('TRUNCATE audit_log');
    const { res } = await discard('portada');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/admin/textos/portada?ok=parte_descartada');
    const r = await rows();
    for (const k of ['hero.title', 'hero.highlight', 'hero.subtitle', 'hero.cta']) expect(r.get(k), k).toMatchObject({ draft: null, has_draft: false });
    expect(r.get('hero.cta')!.published).toBe('Publicado antes');
    expect(r.get('contact.heading')).toMatchObject({ draft: 'Charlemos', has_draft: true }); // otra parte: no se toca
    expect(await dirty()).toBe(true);
    const audit = await t.db.query<{ action: string; entity_id: string; actor: string; detail: { before: string } }>('SELECT action, entity_id, actor, detail FROM audit_log ORDER BY entity_id');
    expect(audit.map((a) => [a.action, a.entity_id, a.actor])).toEqual(['hero.cta', 'hero.highlight', 'hero.subtitle', 'hero.title'].map((k) => ['text_discard', k, A]));
    expect(audit.find((a) => a.entity_id === 'hero.subtitle')!.detail.before).toBe('Sub nuevo'); // lo descartado queda para poder recuperarlo
  });

  it('sin nada para descartar avisa que no había nada; una parte inventada es 400; sin sesión es 401', async () => {
    expect((await discard('portada')).res.headers.get('location')).toBe('/admin/textos/portada?ok=sin_cambios');
    expect(await dirty()).toBe(false);
    for (const bad of ['otra', '', '../portada', 'PORTADA']) expect((await discard(bad)).res.status, bad).toBe(400);
    expect((await send({ accion: 'descartar-seccion', seccion: 'portada' }, { accept: 'text/html', user: false })).res.status).toBe(401);
  });

  it('en cada sección hay un <details> de confirmación sin JavaScript (formulario común, botón recién dentro)', async () => {
    for (const id of ['portada', 'clientes', 'preguntas', 'contacto']) {
      const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
      const html = await (await c.renderToResponse(SectionPage as never, { request: new Request(`${ORIGIN}/admin/textos/${id}`), locals: { user }, params: { seccion: id } } as never)).text();
      const m = /<details class="adm-confirm"><summary>Volver a como está en la página<\/summary>([\s\S]*?)<\/details>/.exec(html);
      expect(m, id).not.toBeNull();
      expect(m![1], id).toContain('<form method="post" action="/api/admin/textos" class="adm-actions" data-ed-discard>');
      expect(m![1], id).toContain(`<input type="hidden" name="seccion" value="${id}">`);
      expect(m![1], id).toContain('name="accion" value="descartar-seccion"');
      expect(m![1], id).toContain('Sí, volver a como está en la página</button>');
    }
  });
});

describe('listas (Clientes y Preguntas): el aviso se ve junto al ítem guardado', () => {
  async function render(path: string, seccion: string) {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    return (await c.renderToResponse(SectionPage as never, { request: new Request(`${ORIGIN}${path}`), locals: { user }, params: { seccion } } as never)).text();
  }
  const itemsPost = async (form: Record<string, string>) => {
    const url = new URL(`${ORIGIN}/api/admin/textos/items`);
    return items({ request: new Request(url, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }), url, params: {}, locals: { user }, cookies: fakeJar().jar } as never);
  };

  it('guardar un ítem redirige con el ítem en la dirección y la pantalla dibuja el aviso dentro de ESE ítem, no arriba', async () => {
    const first = await render('/admin/textos/clientes', 'clientes');
    const id = /<li class="paper adm-card" id="i-([a-z0-9]+)"/.exec(first)![1]!;
    const loc = (await itemsPost({ lista: 'clients', accion: 'guardar', id, name: 'Nombre Nuevo', quote: 'Una frase nueva', detail: 'Una maceta' })).headers.get('location')!;
    expect(loc).toBe(`/admin/textos/clientes?ok=guardado&i=${id}#i-${id}`);
    const html = await render(loc.replace(/#.*/, ''), 'clientes');
    const li = new RegExp(`<li class="paper adm-card" id="i-${id}">([\\s\\S]*?)</li>`).exec(html)![1]!;
    expect(li).toContain('Listo, guardaste el texto.');
    expect(li.indexOf('adm-note')).toBeGreaterThanOrEqual(0);
    expect(li.indexOf('adm-note')).toBeLessThan(li.indexOf('<form'));
    expect(html.match(/Listo, guardaste el texto/g)).toHaveLength(1); // una sola vez: no se repite arriba
    expect(html.slice(0, html.indexOf('data-editor'))).not.toContain('Listo, guardaste');
    // lo mismo en Preguntas
    const faq = await render('/admin/textos/preguntas', 'preguntas');
    const fid = /<li class="paper adm-card" id="i-([a-z0-9]+)"/.exec(faq)![1]!;
    const faqHtml = await render(`/admin/textos/preguntas?ok=guardado&i=${fid}`, 'preguntas');
    expect(new RegExp(`id="i-${fid}">[\\s\\S]*?adm-note[\\s\\S]*?</li>`).test(faqHtml)).toBe(true);
    expect(faqHtml.slice(0, faqHtml.indexOf('data-editor'))).not.toContain('Listo, guardaste');
  });

  it('sin ítem (agregar, borrar) o con un ítem que no existe, el aviso sigue arriba, y lo raro en la dirección no se dibuja', async () => {
    for (const q of ['?ok=agregado', '?ok=borrado', '?ok=guardado&i=nohay', '?ok=guardado&i=<script>']) {
      const html = await render(`/admin/textos/clientes${q}`, 'clientes');
      expect(html.indexOf('adm-note--compact'), q).toBeGreaterThanOrEqual(0);
      expect(html.indexOf('adm-note--compact'), q).toBeLessThan(html.indexOf('data-editor'));
      expect(html, q).not.toContain('<script>');
    }
  });

  it('sin la barra Guardar, cada ítem conserva su Guardar y es el único guardado de la lista', async () => {
    const html = await render('/admin/textos/clientes', 'clientes');
    expect(html.match(/name="accion" value="guardar"/g)!.length).toBeGreaterThan(1);
    expect(html.slice(html.indexOf('data-editor'), html.indexOf('adm-ed-pad'))).not.toMatch(/>Guardar</);
  });
});
