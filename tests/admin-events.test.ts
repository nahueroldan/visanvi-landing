import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guard, type GuardContext } from '../src/lib/guard';
import { createSession } from '../src/lib/session';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import { POST as create } from '../src/pages/api/admin/eventos/index';
import { POST as edit } from '../src/pages/api/admin/eventos/[id]/editar';
import { POST as setStatus } from '../src/pages/api/admin/eventos/[id]/estado';
import { POST as remove } from '../src/pages/api/admin/eventos/[id]/borrar';
import { POST as restore } from '../src/pages/api/admin/eventos/[id]/restaurar';
import EditPage from '../src/pages/admin/eventos/[id].astro';
import IndexPage from '../src/pages/admin/eventos/index.astro';
import NewPage from '../src/pages/admin/eventos/nuevo.astro';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE events, audit_log, sessions, rate_limits; UPDATE site_state SET dirty = false`);
});

const ORIGIN = 'https://visanvi.example';
const user = { email: 'ana@example.com', tokenHash: 'h' };
const token = () => randomBytes(16).toString('base64url');
const body = (o: Record<string, string>) => new URLSearchParams({ form_token: token(), title: 'Taller', type: 'taller', date: '2026-12-20', start_time: '10:00', end_time: '', place: 'Casa', description: '', reserve_url: '', whatsapp_message: '', status: 'draft', ...o });

async function call(handler: (c: never) => Response | Promise<Response>, path: string, o: { params?: Record<string, string>; form?: URLSearchParams | null; user?: typeof user | null } = {}) {
  const url = new URL(ORIGIN + path);
  const headers: Record<string, string> = { origin: ORIGIN };
  if (o.form !== null) headers['content-type'] = 'application/x-www-form-urlencoded';
  const request = new Request(url, { method: 'POST', headers, body: o.form === null ? undefined : (o.form ?? body({})).toString() });
  const jar = fakeJar();
  const locals = o.user === null ? {} : { user };
  const res = await handler({ request, url, params: o.params ?? {}, locals, cookies: jar.jar } as never);
  return { res, jar };
}
const rows = () => t.db.query<{ id: string; title: string; status: string; description: string | null }>('SELECT id, title, status, description FROM events ORDER BY id');
const dirty = async () => (await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty;

describe('endpoints de eventos', () => {
  it('crear: guarda, audita, marca dirty y redirige 303 con no-store', async () => {
    const { res } = await call(create, '/api/admin/eventos', { form: body({ title: 'Feria de primavera', type: 'feria' }) });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/eventos?ok=creado_borrador');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const [e] = await rows();
    expect(e).toMatchObject({ title: 'Feria de primavera', status: 'draft' });
    expect((await t.db.query<{ actor: string; action: string }>('SELECT actor, action FROM audit_log'))).toEqual([{ actor: 'ana@example.com', action: 'event_create' }]);
    expect(await dirty()).toBe(true);
  });

  it('crear con errores: no escribe, guarda el mensaje en una cookie y vuelve al formulario', async () => {
    const { res, jar } = await call(create, '/api/admin/eventos', { form: body({ end_time: '09:00', reserve_url: 'http://x.test', title: 'Con <b>html</b>' }) });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/eventos/nuevo');
    expect(await rows()).toEqual([]);
    expect(await dirty()).toBe(false);
    expect(jar.sets[0]).toMatchObject({ name: '__Host-flash', options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 120 } });
  });

  it('editar, cambiar estado, borrar y restaurar', async () => {
    await call(create, '/api/admin/eventos');
    const id = (await rows())[0]!.id;
    let r = await call(edit, `/api/admin/eventos/${id}/editar`, { params: { id }, form: body({ title: 'Nuevo título', status: 'published' }) });
    expect(r.res.headers.get('Location')).toBe('/admin/eventos?ok=guardado');
    expect((await rows())[0]).toMatchObject({ title: 'Nuevo título', status: 'published' });

    r = await call(setStatus, `/api/admin/eventos/${id}/estado`, { params: { id }, form: new URLSearchParams({ status: 'draft' }) });
    expect(r.res.headers.get('Location')).toBe('/admin/eventos?ok=estado');
    expect((await rows())[0]!.status).toBe('draft');
    r = await call(setStatus, `/api/admin/eventos/${id}/estado`, { params: { id }, form: new URLSearchParams({ status: 'deleted' }) });
    expect(r.res.status).toBe(400);

    r = await call(remove, `/api/admin/eventos/${id}/borrar`, { params: { id }, form: null });
    expect(r.res.headers.get('Location')).toBe('/admin/eventos?ok=borrado');
    expect((await rows())[0]!.status).toBe('deleted');
    r = await call(edit, `/api/admin/eventos/${id}/editar`, { params: { id } });
    expect(r.res.headers.get('Location')).toBe('/admin/eventos?ok=noexiste');

    r = await call(restore, `/api/admin/eventos/${id}/restaurar`, { params: { id }, form: null });
    expect(r.res.headers.get('Location')).toBe('/admin/eventos?ok=restaurado');
    expect((await rows())[0]!.status).toBe('draft');
    expect((await t.db.query<{ action: string }>('SELECT action FROM audit_log ORDER BY id')).map((a) => a.action)).toEqual(['event_create', 'event_update', 'event_status', 'event_delete', 'event_restore']);
  });

  it('ids inválidos: 404 sin tocar la base', async () => {
    for (const handler of [edit, setStatus, remove, restore]) {
      for (const id of ['a/b', '..', 'A', 'a%2fb', 'a%252f', '', 'x'.repeat(81), "a'; DROP TABLE events;--"]) {
        const { res } = await call(handler as never, '/api/admin/eventos/x', { params: { id } });
        expect([id, res.status]).toEqual([id, 404]);
      }
    }
    expect(await t.db.query('SELECT 1 FROM audit_log')).toEqual([]);
  });

  it('cuerpo que no es un formulario: 400; sin usuario: 401', async () => {
    expect((await call(create, '/api/admin/eventos', { form: null })).res.status).toBe(400);
    expect((await call(create, '/api/admin/eventos', { user: null })).res.status).toBe(401);
    expect((await call(remove, '/api/admin/eventos/x', { params: { id: 'x' }, user: null })).res.status).toBe(401);
    expect(await rows()).toEqual([]);
  });
});

describe('rutas de eventos detrás del guard', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  const env = { ADMIN_EMAILS: 'ana@example.com' };
  const routes: [string, string, string, number][] = [
    ['POST', '/api/admin/eventos', '/api/admin/eventos', 401],
    ['POST', '/api/admin/eventos/taller-1/editar', '/api/admin/eventos/[id]/editar', 401],
    ['POST', '/api/admin/eventos/taller-1/estado', '/api/admin/eventos/[id]/estado', 401],
    ['POST', '/api/admin/eventos/taller-1/borrar', '/api/admin/eventos/[id]/borrar', 401],
    ['POST', '/api/admin/eventos/taller-1/restaurar', '/api/admin/eventos/[id]/restaurar', 401],
    ['GET', '/admin/eventos', '/admin/eventos', 302],
    ['GET', '/admin/eventos/nuevo', '/admin/eventos/nuevo', 302],
    ['GET', '/admin/eventos/taller-1', '/admin/eventos/[id]', 302],
  ];
  async function run(method: string, path: string, pattern: string, o: { origin?: string | null; token?: string } = {}) {
    const url = new URL(ORIGIN + path);
    const headers: Record<string, string> = {};
    if (o.origin !== null && (o.origin !== undefined || method !== 'GET')) headers.origin = o.origin ?? ORIGIN;
    const ctx: GuardContext = { request: new Request(url, { method, headers }), url, routePattern: pattern, cookies: fakeJar(o.token ? { '__Host-session': o.token } : {}).jar, locals: {} };
    const next = vi.fn(async () => new Response('ok'));
    const response = await guard(ctx, { db: t.db, env, now: () => now }, next);
    return { response, next };
  }

  it('sin sesión: 401 en la API y redirect al login en las páginas', async () => {
    for (const [method, path, pattern, status] of routes) {
      const { response, next } = await run(method, path, pattern);
      expect([method, path, response.status]).toEqual([method, path, status]);
      expect(next).not.toHaveBeenCalled();
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
  });

  it('un POST sin Origin (o cruzado) da 403, aun con sesión válida', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    for (const [method, path, pattern] of routes.filter((r) => r[0] === 'POST')) {
      for (const origin of [null, 'https://evil.example', 'null']) {
        const { response, next } = await run(method, path, pattern, { origin, token: s.token });
        expect([path, String(origin), response.status]).toEqual([path, String(origin), 403]);
        expect(next).not.toHaveBeenCalled();
      }
      expect((await run(method, path, pattern, { token: s.token })).next).toHaveBeenCalledOnce();
    }
  });

  it('ids con evasiones dan 400 antes de la sesión', async () => {
    for (const path of ['/api/admin/eventos/x%2f..%2fauth/borrar', '/api/admin/eventos/%252e%252e/borrar', '/admin/eventos/x%2F..%2F..%2Fes', '/admin/eventos/..%5c..']) {
      const pattern = path.startsWith('/api') ? '/api/admin/eventos/[id]/borrar' : '/admin/eventos/[id]';
      expect([path, (await run('POST', path, pattern)).response.status]).toEqual([path, 400]);
    }
  });
});

describe('páginas', () => {
  const render = async (page: never, path: string, o: { params?: Record<string, string>; cookie?: string; user?: boolean } = {}) => {
    const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
    const request = new Request(`http://localhost:4321${path}`, { headers: o.cookie ? { cookie: o.cookie } : {} });
    const res = await c.renderToResponse(page, { request, params: o.params, locals: o.user === false ? {} : { user } });
    return { res, html: await res.text() };
  };
  const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  // Etiquetas reales del HTML (el tokenizador respeta las comillas: `<` dentro de un atributo entre comillas es inerte)
  const tags = (html: string) => [...html.matchAll(/<([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g)].map((m) => m[1]!.toLowerCase());
  // El layout trae dos scripts propios (/admin.js y /admin-help.js, externos); cualquier otro, o un img/b/svg, vendría del contenido
  const noInjected = (html: string) => {
    const names = tags(html);
    expect(names.filter((n) => n === 'script')).toHaveLength(2);
    for (const n of ['img', 'b', 'svg', 'iframe']) expect(names).not.toContain(n);
  };

  it('el listado escapa título, lugar y lo sacado de la página; muestra "Recuperar"', async () => {
    await t.pg.query(
      `INSERT INTO events (id, type, title, date, start_time, place, description, status, deleted_at) VALUES
       ('a-1','taller',$1,'2026-12-20','10:00',$1,$1,'published',NULL), ('b-2','feria','Borrada','2026-12-21','11:00','Plaza','x','deleted', now())`,
      [evil],
    );
    const { res, html } = await render(IndexPage as never, '/admin/eventos?ok=creado_borrador');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    noInjected(html);
    expect(html).toContain('<h3>&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(2)&gt;</h3>');
    expect(html).toContain('Listo, lo guardaste. Todavía no se muestra en la página');
    expect(html).toContain('/api/admin/eventos/b-2/restaurar');
    expect(html).toContain('Recuperar');
    expect(html).toContain('/api/admin/eventos/a-1/borrar');
  });

  it('el mensaje ?ok= solo toma texto de la lista fija', async () => {
    const { html } = await render(IndexPage as never, `/admin/eventos?ok=${encodeURIComponent('<b>hola</b>')}`);
    expect(html).not.toContain('<b>hola</b>');
    expect(html).not.toContain('hola');
  });

  it('el formulario de edición escapa la descripción (incluido </textarea>)', async () => {
    await t.pg.query(`INSERT INTO events (id, type, title, date, start_time, place, description) VALUES ('e-1','taller','T','2026-12-20','10:00','L',$1)`, [`</textarea>${evil}`]);
    const { res, html } = await render(EditPage as never, '/admin/eventos/e-1', { params: { id: 'e-1' } });
    expect(res.status).toBe(200);
    noInjected(html);
    expect(html).toContain('&lt;/textarea&gt;&lt;script&gt;');
    expect(tags(html).filter((n) => n === 'textarea')).toHaveLength(2); // descripción y mensaje de WhatsApp
  });

  it('id inválido, inexistente o en la papelera: 404', async () => {
    await t.pg.query(`INSERT INTO events (id, type, title, date, start_time, place, status, deleted_at) VALUES ('del-1','taller','T','2026-12-20','10:00','L','deleted', now())`);
    for (const id of ['a/b', '..', 'A', 'a%2fb', 'nope', 'del-1']) {
      expect([id, (await render(EditPage as never, '/admin/eventos/x', { params: { id } })).res.status]).toEqual([id, 404]);
    }
  });

  it('con errores: 422, aria-invalid y aria-describedby asociados, resumen con foco y valores conservados', async () => {
    const { res: post, jar } = await call(create, '/api/admin/eventos', { form: body({ end_time: '09:00', reserve_url: 'http://x.test', title: '"><b>x</b>' }) });
    expect(post.status).toBe(303);
    // http://localhost usa la cookie sin prefijo
    const { res, html } = await render(NewPage as never, '/admin/eventos/nuevo', { cookie: `flash=${jar.sets[0]!.value}` });
    expect(res.status).toBe(422);
    expect(html).toContain('role="alert"');
    expect(html).toContain('autofocus');
    expect(html).toMatch(/id="f-end_time"[^>]*aria-invalid="true"[^>]*aria-describedby="e-end_time"|aria-invalid="true"[^>]*id="f-end_time"/);
    expect(html).toContain('id="e-end_time"');
    expect(html).toContain('id="e-reserve_url"');
    expect(html).toContain('aria-describedby="e-reserve_url"');
    noInjected(html);
    expect(html).toContain('value="&quot;><b>x</b>"'); // la comilla escapada no deja salir del atributo
    for (const f of ['title', 'type', 'date', 'start_time', 'end_time', 'place', 'description', 'reserve_url', 'whatsapp_message', 'status']) expect(html).toMatch(new RegExp(`<label[^>]*for="f-${f}"`));
  });

  it('sin errores previos el formulario nuevo da 200 y no usa cookies ajenas', async () => {
    const { res } = await render(NewPage as never, '/admin/eventos/nuevo', { cookie: 'flash=basura' });
    expect(res.status).toBe(200);
  });
});

describe('textos, mensajes y errores amigables', () => {
  const render = async (page: never, path: string, o: { params?: Record<string, string> } = {}) => {
    const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
    const res = await c.renderToResponse(page, { request: new Request(`http://localhost:4321${path}`), params: o.params, locals: { user } });
    return { res, html: await res.text() };
  };
  const WHEN = 'Lo que elegís &quot;Todavía no&quot; no se ve en la página. Los cambios en lo que ya se ve salen cuando publicás o, a más tardar, en la actualización automática de las 3 de la mañana.';

  it('el formulario dice la verdad sobre cuándo sale un cambio, trae token y se deshabilita al enviar', async () => {
    const a = await render(NewPage as never, '/admin/eventos/nuevo');
    expect(a.html).not.toContain(WHEN); // la explicación de cuándo sale un cambio ya no va en el formulario
    expect(a.html).toContain('data-once');
    const tokenA = /name="form_token" value="([A-Za-z0-9_-]{22,})"/.exec(a.html)?.[1];
    const tokenB = /name="form_token" value="([A-Za-z0-9_-]{22,})"/.exec((await render(NewPage as never, '/admin/eventos/nuevo')).html)?.[1];
    expect(tokenA).toBeTruthy();
    expect(tokenA).not.toBe(tokenB);
    // el script que deshabilita el botón es un archivo propio (la CSP del panel no admite scripts inline); el formulario funciona sin él
    expect(readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8')).toContain('form[data-once]');
    expect(readFileSync(new URL('../src/layouts/AdminLayout.astro', import.meta.url), 'utf8')).toContain('src="/admin.js"');
  });

  it('mensajes: según el estado al crear, y "guardado" y "estado" avisan que falta publicar, con los botones de siguiente paso', async () => {
    const msg = async (k: string) => (await render(IndexPage as never, `/admin/eventos?ok=${k}`)).html;
    const draft = await msg('creado_borrador');
    expect(draft).toContain('Todavía no se muestra en la página');
    expect(draft).not.toContain('Publicar en la página');
    expect(draft).toContain('Agregar otro');
    for (const k of ['creado_publicado', 'guardado', 'estado']) {
      const html = await msg(k);
      expect(html, k).toContain('falta publicar.');
      expect(/<div class="adm-note adm-note--compact"[\s\S]*?<\/div>\s*<\/div>/.exec(html)![0], k).not.toContain('Publicar'); // "Publicar" está en la barra de arriba
      expect(html, k).toContain('Agregar otro');
      expect(html, k).not.toContain('>Panel<');
    }
    expect(await msg('creado')).not.toContain('adm-note"'); // la clave vieja ya no existe
  });

  it('el listado ofrece "Mostrar en la página" y marca los cambios pendientes en la barra de arriba (sin cartel grande)', async () => {
    await t.pg.query(`INSERT INTO events (id, type, title, date, start_time, place) VALUES ('d-1','taller','Borrador','2026-12-20','10:00','L')`);
    await t.pg.exec(`UPDATE site_state SET dirty = true`);
    const { html } = await render(IndexPage as never, '/admin/eventos');
    expect(html).toContain('Mostrar en la página');
    expect(html).not.toMatch(/>Publicar<\/button>/);
    expect(html).not.toContain('Hiciste cambios que todavía no se ven');
    expect(html).toContain('<a href="/admin/publicar?desde=eventos" class="btn btn-primary adm-publish" data-publish-open aria-label="Publicar: hay cambios sin publicar">Publicar<span class="adm-dot" aria-hidden="true"></span></a>');
    expect(html.match(/<dialog[^>]*data-publish-dialog/g)).toHaveLength(1); // el modal de confirmación, una sola vez
    await t.pg.exec(`UPDATE site_state SET dirty = false`);
    const clean = (await render(IndexPage as never, '/admin/eventos')).html;
    expect(clean).toContain('<button type="button" class="btn btn-primary adm-publish" disabled>Publicar</button>');
    expect(clean).not.toContain('data-publish-dialog');
  });

  it('fecha fuera de rango: el formulario vuelve con el error asociado al campo', async () => {
    const { jar } = await call(create, '/api/admin/eventos', { form: body({ date: '0000-01-01' }) });
    const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
    const res = await c.renderToResponse(NewPage as never, { request: new Request('http://localhost:4321/admin/eventos/nuevo', { headers: { cookie: `flash=${jar.sets[0]!.value}` } }), locals: { user } });
    const html = await res.text();
    expect(res.status).toBe(422);
    expect(html).toContain('Día: el año tiene que estar entre 2020 y 2100');
    expect(html).toContain('aria-describedby="e-date"');
  });

  it('el formulario no trae textos de ayuda (ni "Ej.:" sueltos ni explicaciones) pero sí etiquetas, contadores y validaciones', async () => {
    const { html: blank } = await render(NewPage as never, '/admin/eventos/nuevo');
    const text = blank.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    for (const w of ['Tocá y elegí', 'Es el mensaje que aparece escrito', 'Pegá la dirección completa', 'Escribí solo texto', 'Con estos cinco datos alcanza', 'Vamos a armar una kokedama', 'Lo que elegís', 'No pasa nada, no se perdió']) expect(text, w).not.toContain(w);
    expect(blank).not.toMatch(/class="adm-hint"[^>]*>Ej\./);
    expect(blank).not.toContain('class="adm-lead"');
    for (const f of ['Nombre del taller o feria', 'Día', '¿A qué hora empieza?', 'Lugar']) expect(text, f).toContain(f);
    // contador de letras donde hay límite largo, asociado al campo
    expect(blank).toMatch(/<textarea[^>]*aria-describedby="c-description"[^>]*data-count="c-description"/);
    expect(blank).toContain('id="c-description"');
    // las validaciones siguen: resumen, error en el campo y asociación
    const { jar } = await call(create, '/api/admin/eventos', { form: body({ date: '0000-01-01' }) });
    const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
    const html = await (await c.renderToResponse(NewPage as never, { request: new Request('http://localhost:4321/admin/eventos/nuevo', { headers: { cookie: `flash=${jar.sets[0]!.value}` } }), locals: { user } })).text();
    expect(html).toMatch(/Revisá (este dato|estos datos)/);
    expect(html).toContain('id="e-date"');
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('No pasa nada, no se perdió nada de lo que escribiste');
  });

  it('si la descripción no entra en la cookie, el campo muestra "No pudimos conservar la descripción"', async () => {
    const description = 'ñandú '.repeat(330); // 1980 caracteres: con el resto del formulario supera los 4 KB de la cookie
    const { jar } = await call(create, '/api/admin/eventos', { form: body({ description, end_time: '09:00', start_time: '10:00', title: 'T'.repeat(120), place: 'P'.repeat(160), whatsapp_message: 'w'.repeat(300), reserve_url: 'http://x.test/' + 'a'.repeat(400) }) });
    const stored = jar.sets[0]!.value;
    expect(stored.length).toBeLessThanOrEqual(3500);
    const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
    const html = await (await c.renderToResponse(NewPage as never, { request: new Request('http://localhost:4321/admin/eventos/nuevo', { headers: { cookie: `flash=${stored}` } }), locals: { user } })).text();
    expect(html).toContain('No pudimos conservar la descripción: volvé a pegarla');
    expect(html).toContain('id="e-description"');
    expect(html).toMatch(/id="f-description"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*id="f-description"/);
    // una descripción que sí entra no genera el aviso
    const small = await call(create, '/api/admin/eventos', { form: body({ description: 'corta', end_time: '09:00' }) });
    expect(Buffer.from(small.jar.sets[0]!.value, 'base64url').toString()).not.toContain('No pudimos conservar');
  });

  it('crear dos veces con el mismo token crea un solo evento', async () => {
    const form = body({ title: 'Doble clic' });
    const first = await call(create, '/api/admin/eventos', { form });
    const second = await call(create, '/api/admin/eventos', { form });
    expect(first.res.headers.get('Location')).toBe('/admin/eventos?ok=creado_borrador');
    expect(second.res.headers.get('Location')).toBe('/admin/eventos?ok=duplicado');
    expect(await rows()).toHaveLength(1);
    expect(await t.db.query('SELECT 1 FROM audit_log')).toHaveLength(1);
  });

  it('crear publicado usa su propia clave; sin token o con token mal formado: 400', async () => {
    expect((await call(create, '/api/admin/eventos', { form: body({ status: 'published' }) })).res.headers.get('Location')).toBe('/admin/eventos?ok=creado_publicado');
    for (const bad of [null, '', 'corto', 'x'.repeat(65), 'con espacios y símbolos !!!!!!']) {
      const f = body({});
      if (bad === null) f.delete('form_token'); else f.set('form_token', bad);
      expect([String(bad), (await call(create, '/api/admin/eventos', { form: f })).res.status]).toEqual([String(bad), 400]);
    }
    expect(await rows()).toHaveLength(1);
  });

  it('fecha fuera de 2020-2100: error claro en el formulario y nada llega a la base (antes era un 500)', async () => {
    const { res, jar } = await call(create, '/api/admin/eventos', { form: body({ date: '0000-01-01' }) });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/eventos/nuevo');
    expect(await rows()).toEqual([]);
    expect(jar.sets[0]).toBeTruthy();
  });

  it('error de la base: página amigable con link de vuelta (o JSON si el cliente lo pide) y sin filtrar el mensaje', async () => {
    const real = h.db;
    h.db = { query: async () => { throw Object.assign(new Error('connection to postgres://user:secret@host failed'), { code: '08006' }); } };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const post = (accept: string) => {
        const url = new URL(`${ORIGIN}/api/admin/eventos`);
        const request = new Request(url, { method: 'POST', headers: { origin: ORIGIN, accept, 'content-type': 'application/x-www-form-urlencoded' }, body: body({}).toString() });
        return create({ request, url, params: {}, locals: { user }, cookies: fakeJar().jar } as never);
      };
      const res = await post('text/html');
      expect(res.status).toBe(500);
      const html = await res.text();
      expect(html).toContain('No pudimos guardar');
      expect(html).toContain('href="/admin"');
      expect(html).not.toContain('secret');
      const j = await post('application/json');
      expect(j.status).toBe(500);
      expect(await j.json()).toEqual({ error: 'server_error' });
      expect(JSON.stringify(spy.mock.calls)).not.toContain('secret');
      expect(JSON.stringify(spy.mock.calls)).toContain('08006');
    } finally { h.db = real; spy.mockRestore(); }
  });

  it('404 de un evento borrado o inexistente: página con link de vuelta', async () => {
    await t.pg.query(`INSERT INTO events (id, type, title, date, start_time, place, status, deleted_at) VALUES ('del-2','taller','T','2026-12-20','10:00','L','deleted', now())`);
    for (const id of ['del-2', 'nope', 'a/b']) {
      const { res, html } = await render(EditPage as never, '/admin/eventos/x', { params: { id } });
      expect([id, res.status]).toEqual([id, 404]);
      expect(html).toContain('No encontramos ese taller o feria');
      expect(html).toContain('href="/admin/eventos"');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
  });

  it('un POST de formulario (Accept html) a un id inválido da una página 404; sin Accept, JSON', async () => {
    const url = new URL(`${ORIGIN}/api/admin/eventos/x/borrar`);
    const mk = (accept?: string) => remove({ request: new Request(url, { method: 'POST', headers: { origin: ORIGIN, ...(accept ? { accept } : {}) } }), url, params: { id: '..' }, locals: { user }, cookies: fakeJar().jar } as never);
    const html = await mk('text/html');
    expect(html.status).toBe(404);
    expect(await html.text()).toContain('Volver a Talleres y ferias');
    expect(await (await mk()).json()).toEqual({ error: 'not_found' });
  });
});

describe('guard: errores amigables para formularios', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  const env = { ADMIN_EMAILS: 'ana@example.com' };
  async function run(method: string, path: string, pattern: string, o: { accept?: string; origin?: string | null; token?: string; at?: Date } = {}) {
    const url = new URL(ORIGIN + path);
    const headers: Record<string, string> = {};
    if (o.accept) headers.accept = o.accept;
    if (o.origin !== null && (o.origin !== undefined || method !== 'GET')) headers.origin = o.origin ?? ORIGIN;
    const ctx: GuardContext = { request: new Request(url, { method, headers }), url, routePattern: pattern, cookies: fakeJar(o.token ? { '__Host-session': o.token } : {}).jar, locals: {} };
    const next = vi.fn(async () => new Response('ok'));
    const response = await guard(ctx, { db: t.db, env, now: () => o.at ?? now }, next);
    return { response, next };
  }
  const HTML = 'text/html,application/xhtml+xml,*/*;q=0.8';

  it('sesión vencida al guardar: página "Tu sesión se cerró" con botón para entrar de nuevo', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    const later = new Date(now.getTime() + 31 * 24 * 3600 * 1000);
    const r = await run('POST', '/api/admin/eventos', '/api/admin/eventos', { accept: HTML, token: s.token, at: later });
    expect(r.response.status).toBe(401);
    const html = await r.response.text();
    expect(html).toContain('Tu sesión se cerró');
    expect(html).toContain('Lo que escribiste no se guardó: copialo antes de entrar de nuevo');
    expect(html).toContain('Entrar de nuevo');
    expect(html).toContain('href="/api/auth/login"');
    expect(r.response.headers.get('Content-Type')).toMatch(/text\/html/);
    expect(r.response.headers.get('Cache-Control')).toBe('no-store');
    expect(r.next).not.toHaveBeenCalled();
  });

  it('403, 400 y 429 también son páginas con link de vuelta cuando el cliente es un navegador', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    const forbidden = await run('POST', '/api/admin/eventos', '/api/admin/eventos', { accept: HTML, origin: 'https://evil.example', token: s.token });
    expect(forbidden.response.status).toBe(403);
    expect(await forbidden.response.text()).toContain('href="/admin"');
    const bad = await run('POST', '/api/admin/eventos/x%2f../borrar', '/api/admin/eventos/[id]/borrar', { accept: HTML });
    expect(bad.response.status).toBe(400);
    expect(await bad.response.text()).toContain('Volver al inicio');
    let limited = 0;
    for (let i = 0; i < 62; i++) {
      const r = await run('POST', '/api/admin/eventos', '/api/admin/eventos', { accept: HTML, token: s.token });
      if (r.response.status === 429) { limited++; expect(r.response.headers.get('Retry-After')).toBeTruthy(); expect(await r.response.text()).toContain('Fue muy rápido'); }
    }
    expect(limited).toBeGreaterThan(0);
  });

  it('sin Accept html (o con application/json) siguen siendo JSON; sin sesión, las páginas redirigen', async () => {
    for (const accept of [undefined, 'application/json', '*/*', 'text/html, application/json']) {
      const r = await run('POST', '/api/admin/eventos', '/api/admin/eventos', { accept });
      expect([String(accept), r.response.status, r.response.headers.get('Content-Type')]).toEqual([String(accept), 401, 'application/json; charset=utf-8']);
    }
    expect((await run('GET', '/admin/eventos', '/admin/eventos', { accept: HTML })).response.status).toBe(302);
  });
});
