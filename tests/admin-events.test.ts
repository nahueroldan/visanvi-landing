import { experimental_AstroContainer as AstroContainer } from 'astro/container';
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
const body = (o: Record<string, string>) => new URLSearchParams({ title: 'Taller', type: 'taller', date: '2026-12-20', start_time: '10:00', end_time: '', place: 'Casa', description: '', reserve_url: '', whatsapp_message: '', status: 'draft', ...o });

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
    expect(res.headers.get('Location')).toBe('/admin/eventos?ok=creado');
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
  // El layout trae dos scripts propios; cualquier otro, o un img/b/svg, vendría del contenido
  const noInjected = (html: string) => {
    const names = tags(html);
    expect(names.filter((n) => n === 'script')).toHaveLength(2);
    for (const n of ['img', 'b', 'svg', 'iframe']) expect(names).not.toContain(n);
  };

  it('el listado escapa título, lugar y papelera; muestra "Restaurar"', async () => {
    await t.pg.query(
      `INSERT INTO events (id, type, title, date, start_time, place, description, status, deleted_at) VALUES
       ('a-1','taller',$1,'2026-12-20','10:00',$1,$1,'published',NULL), ('b-2','feria','Borrada','2026-12-21','11:00','Plaza','x','deleted', now())`,
      [evil],
    );
    const { res, html } = await render(IndexPage as never, '/admin/eventos?ok=creado');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    noInjected(html);
    expect(html).toContain('<h3>&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(2)&gt;</h3>');
    expect(html).toContain('Evento creado');
    expect(html).toContain('/api/admin/eventos/b-2/restaurar');
    expect(html).toContain('Restaurar');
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
    expect(html).toContain('aria-describedby="h-reserve_url e-reserve_url"');
    noInjected(html);
    expect(html).toContain('value="&quot;><b>x</b>"'); // la comilla escapada no deja salir del atributo
    for (const f of ['title', 'type', 'date', 'start_time', 'end_time', 'place', 'description', 'reserve_url', 'whatsapp_message', 'status']) expect(html).toContain(`<label for="f-${f}">`);
  });

  it('sin errores previos el formulario nuevo da 200 y no usa cookies ajenas', async () => {
    const { res } = await render(NewPage as never, '/admin/eventos/nuevo', { cookie: 'flash=basura' });
    expect(res.status).toBe(200);
  });
});
