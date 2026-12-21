import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guard, type GuardContext } from '../src/lib/guard';
import { afterLoginPath, loginHref, refererPath, safeAdminPath } from '../src/lib/return-to';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

describe('safeAdminPath', () => {
  it('acepta rutas internas del panel', () => {
    for (const p of ['/admin', '/admin/', '/admin/eventos', '/admin/eventos/12', '/admin/textos/portada', '/admin/textos/portada/titulo', '/admin/eventos?desde=textos', '/admin/galeria/nueva?x=1&y=2']) {
      expect(safeAdminPath(p), p).toBe(p);
    }
  });
  it('rechaza rutas maliciosas o fuera del panel', () => {
    const bad = [
      '//evil.com', '//evil.com/admin', '/\\evil.com', '/\\/evil.com', '\\\\evil.com', 'https://evil.com', 'http://localhost/admin', 'javascript:alert(1)', 'data:text/html,x',
      '/admin/../x', '/admin/..', '/admin/./x', '/admin//x', '/admin/x/../../y', '/admin/%2e%2e/x', '/admin%2f..%2fx', '/admin/%2fevil', '/admin/%5cevil', '/admin%5c', '/%2F%2Fevil.com', '/admin/%252e',
      '/admin\\evil', '/admin\n/x', '/admin\r\nSet-Cookie: a=b', '/admin /x', '/admin?x=\\evil', '/admin#x', '/admin?next=https://evil.com', '/admin?x=%2f%2fevil.com',
      '/administrador', '/admin.evil.com', '/Admin', '/ADMIN/x', '/es/', '/', '/api/auth/login', '/api/admin/events', 'admin', '', ' /admin', '/admin/' + 'a'.repeat(400),
    ];
    for (const p of bad) expect(safeAdminPath(p), JSON.stringify(p)).toBeNull();
  });
  it('rechaza lo que no es texto', () => {
    for (const v of [null, undefined, 42, {}, ['/admin'], true]) expect(safeAdminPath(v)).toBeNull();
  });
});

describe('loginHref / afterLoginPath', () => {
  it('sin ruta válida el login queda a secas; con ruta válida la lleva codificada', () => {
    expect(loginHref(null)).toBe('/api/auth/login');
    expect(loginHref('//evil.com')).toBe('/api/auth/login');
    expect(loginHref('/admin/eventos/12')).toBe('/api/auth/login?desde=%2Fadmin%2Feventos%2F12');
  });
  it('tras el login: ruta válida o Inicio', () => {
    expect(afterLoginPath('/admin/eventos/12')).toBe('/admin/eventos/12');
    expect(afterLoginPath(undefined)).toBe('/admin');
    expect(afterLoginPath('//evil.com')).toBe('/admin');
  });
});

describe('refererPath', () => {
  const url = new URL('https://visanvi.example/api/admin/textos');
  const req = (referer?: string) => new Request(url, { headers: referer ? { referer } : {} });
  it('toma ruta y query del mismo sitio', () => {
    expect(refererPath(req('https://visanvi.example/admin/textos/portada'), url)).toBe('/admin/textos/portada');
    expect(refererPath(req('https://visanvi.example/admin/eventos?desde=textos#x'), url)).toBe('/admin/eventos?desde=textos');
  });
  it('ignora otro sitio, ausente, basura o fuera del panel', () => {
    for (const r of [undefined, 'https://evil.com/admin/eventos', 'http://visanvi.example/admin', 'no es una url', 'https://visanvi.example/es/', 'https://visanvi.example/admin/%2e%2e/x', 'https://visanvi.example.evil.com/admin']) {
      expect(refererPath(req(r), url), String(r)).toBeNull();
    }
  });
});

describe('guard: la sesión vencida conserva el origen', () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => { t = await createTestDb(); });
  afterAll(async () => { await t.pg.close(); });
  beforeEach(async () => { await t.pg.exec('TRUNCATE sessions, rate_limits, audit_log'); });

  const ORIGIN = 'https://visanvi.example';
  async function run(path: string, o: { method?: string; referer?: string; accept?: string } = {}) {
    const method = o.method ?? 'GET';
    const url = new URL(ORIGIN + path);
    const headers: Record<string, string> = {};
    if (method !== 'GET') headers.origin = ORIGIN;
    if (o.referer) headers.referer = o.referer;
    if (o.accept) headers.accept = o.accept;
    const ctx: GuardContext = { request: new Request(url, { method, headers }), url, routePattern: undefined, cookies: fakeJar({}).jar, locals: {} };
    return guard(ctx, { db: t.db, env: { ADMIN_EMAILS: 'ana@example.com' } }, vi.fn(async () => new Response('ok')));
  }

  it('GET a una página del panel: redirige al login con ?desde= de esa página', async () => {
    const res = await run('/admin/eventos/12');
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/api/auth/login?desde=%2Fadmin%2Feventos%2F12');
    expect((await run('/admin')).headers.get('Location')).toBe('/api/auth/login?desde=%2Fadmin');
    expect((await run('/admin/eventos?desde=textos')).headers.get('Location')).toBe('/api/auth/login?desde=%2Fadmin%2Feventos%3Fdesde%3Dtextos');
  });
  it('un POST que venció: el link "Entrar de nuevo" lleva a la página de origen (Referer), no al POST', async () => {
    const res = await run('/api/admin/textos', { method: 'POST', referer: `${ORIGIN}/admin/textos/portada`, accept: 'text/html' });
    expect(res.status).toBe(401);
    const html = await res.text();
    expect(html).toContain('href="/api/auth/login?desde=%2Fadmin%2Ftextos%2Fportada"');
    expect(html).not.toContain('desde=%2Fapi');
  });
  it('un guardado en JSON: el campo login trae el origen', async () => {
    const res = await run('/api/admin/textos', { method: 'POST', referer: `${ORIGIN}/admin/textos/portada`, accept: 'application/json' });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'unauthorized', login: '/api/auth/login?desde=%2Fadmin%2Ftextos%2Fportada' });
  });
  it('sin Referer o con Referer ajeno: login a secas (Inicio tras entrar)', async () => {
    for (const referer of [undefined, 'https://evil.com/admin/textos/portada', `${ORIGIN}/es/`]) {
      const res = await run('/api/admin/textos', { method: 'POST', referer, accept: 'application/json' });
      expect((await res.json()).login).toBe('/api/auth/login');
    }
    expect((await run('/admin/eventos', { method: 'POST', referer: 'https://evil.com/admin' })).headers.get('Location')).toBe('/api/auth/login');
  });
  it('un GET con % en el query (%2f) no es un destino válido: login a secas', async () => {
    const res = await run('/admin/eventos?q=%2f');
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/api/auth/login');
  });
  it('un POST a una página del panel vuelve al Referer, no a la ruta del POST', async () => {
    const res = await run('/admin/eventos', { method: 'POST', referer: `${ORIGIN}/admin/eventos/nuevo` });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/api/auth/login?desde=%2Fadmin%2Feventos%2Fnuevo');
  });
});
