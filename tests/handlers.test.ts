import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guard, type GuardContext } from '../src/lib/guard';
import { createSession, hashToken } from '../src/lib/session';
import { CLIENT_ID, fakeJar, goodClaims } from './helpers/http';
import { createTestDb } from './helpers/pglite';

// Google y la base se mockean: sin red.
const h = vi.hoisted(() => ({ db: null as unknown, claims: null as unknown, exchange: null as null | ((code: string, verifier: string) => void) }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));
vi.mock('arctic', async (orig) => {
  const real = await orig<typeof import('arctic')>();
  class FakeGoogle {
    createAuthorizationURL = (state: string, verifier: string) => new URL(`https://accounts.google.com/o/oauth2/v2/auth?state=${state}&v=${verifier.length}`);
    validateAuthorizationCode = async (code: string, verifier: string) => {
      h.exchange?.(code, verifier);
      if (h.claims === 'throw') throw new Error('invalid_grant');
      return { idToken: () => 'fake.jwt.token' };
    };
  }
  return { ...real, Google: FakeGoogle, decodeIdToken: () => h.claims };
});

import { GET as login } from '../src/pages/api/auth/login';
import { GET as callback } from '../src/pages/api/auth/callback';
import { POST as logout } from '../src/pages/api/auth/logout';
import { POST as revokeAll } from '../src/pages/api/admin/sessions/revoke-all';
import { POST as revokeAllGlobal } from '../src/pages/api/admin/sessions/revoke-all-global';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec('TRUNCATE sessions, rate_limits, audit_log');
  h.claims = goodClaims();
  h.exchange = null;
  vi.stubEnv('GOOGLE_CLIENT_ID', CLIENT_ID);
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret');
  vi.stubEnv('DATABASE_URL', 'postgres://mock');
  vi.stubEnv('ADMIN_EMAILS', 'ana@example.com');
  vi.stubEnv('RATE_LIMIT_SECRET', 'test-secret');
});

const ORIGIN = 'https://visanvi.example';
const state = 'S'.repeat(22);
const verifier = 'V'.repeat(43);

function ctx(path: string, o: { method?: string; cookies?: Record<string, string>; origin?: string | null; ip?: string } = {}) {
  const url = new URL(ORIGIN + path);
  const method = o.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (o.origin !== null && (o.origin !== undefined || method !== 'GET')) headers.origin = o.origin ?? ORIGIN;
  const jar = fakeJar(o.cookies ?? {});
  const redirect = (loc: string, status = 302) => new Response(null, { status, headers: { Location: loc } });
  const api = { url, request: new Request(url, { method, headers }), cookies: jar.jar, clientAddress: o.ip ?? '203.0.113.7', locals: {} as GuardContext['locals'], redirect };
  return { api: api as never, jar, locals: api.locals };
}
const sessions = async () => Number((await t.db.query<{ n: string }>('SELECT count(*) AS n FROM sessions'))[0]!.n);
const cb = (o: Parameters<typeof ctx>[1] = {}, q = `code=abc&state=${state}`) => ctx(`/api/auth/callback?${q}`, { cookies: { '__Host-oauth': `${state}.${verifier}` }, ...o });

describe('GET /api/auth/login', () => {
  it('redirige a Google y fija la cookie oauth (HttpOnly, Secure, Lax, 10 min, Path=/)', async () => {
    const c = ctx('/api/auth/login');
    const res = await login(c.api);
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect(c.jar.sets[0]).toMatchObject({ name: '__Host-oauth', options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 600 } });
    expect(c.jar.sets[0]!.value).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43,}$/);
  });
  it('?desde= válido: lo guarda en la cookie __Host-desde; inválido o ausente: no guarda nada', async () => {
    const ok = ctx('/api/auth/login?desde=%2Fadmin%2Feventos%2F12');
    await login(ok.api);
    expect(ok.jar.sets.find((c) => c.name === '__Host-desde')).toMatchObject({ value: '/admin/eventos/12', options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 600 } });
    for (const q of ['', '?desde=', '?desde=%2F%2Fevil.com', '?desde=https%3A%2F%2Fevil.com', '?desde=%2Fadmin%2F..%2Fx', '?desde=%2F%5Cevil']) {
      const c = ctx(`/api/auth/login${q}`);
      expect((await login(c.api)).status, q).toBe(302);
      expect(c.jar.sets.some((s) => s.name === '__Host-desde'), q).toBe(false);
    }
  });
  it('sin ?desde= válido borra la cookie __Host-desde vieja (mismos atributos); con uno válido la reemplaza', async () => {
    const attrs = { path: '/', secure: true, httpOnly: true, sameSite: 'lax' };
    for (const q of ['', '?desde=%2F%2Fevil.com', '?desde=%2Fadmin%2F..%2Fx']) {
      const c = ctx(`/api/auth/login${q}`, { cookies: { '__Host-desde': '/admin/eventos/viejo' } });
      await login(c.api);
      expect(c.jar.deletes.find((d) => d.name === '__Host-desde'), q).toEqual({ name: '__Host-desde', options: attrs });
      expect(c.jar.values.has('__Host-desde'), q).toBe(false);
    }
    const ok = ctx('/api/auth/login?desde=%2Fadmin%2Ftextos%2Fportada', { cookies: { '__Host-desde': '/admin/eventos/viejo' } });
    await login(ok.api);
    expect(ok.jar.deletes.some((d) => d.name === '__Host-desde')).toBe(false);
    expect(ok.jar.values.get('__Host-desde')).toBe('/admin/textos/portada');
  });
  it('en localhost http la cookie se llama desde y no lleva Secure (fijarla y borrarla)', async () => {
    const local = (path: string, cookies: Record<string, string> = {}) => {
      const c = ctx(path, { cookies });
      (c.api as { url: URL }).url = new URL(`http://localhost:4321${path}`);
      return c;
    };
    const set = local('/api/auth/login?desde=%2Fadmin%2Feventos');
    await login(set.api);
    expect(set.jar.sets.find((s) => s.name === 'desde')).toMatchObject({ value: '/admin/eventos', options: { secure: false, httpOnly: true, sameSite: 'lax', path: '/' } });
    expect(set.jar.sets.some((s) => s.name === '__Host-desde')).toBe(false);
    const del = local('/api/auth/login', { desde: '/admin/viejo' });
    await login(del.api);
    expect(del.jar.deletes.find((d) => d.name === 'desde')).toEqual({ name: 'desde', options: { path: '/', secure: false, httpOnly: true, sameSite: 'lax' } });
  });
  it('sin configuración: 503 "El panel todavía no está listo"', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    const res = await login(ctx('/api/auth/login').api);
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('El panel todavía no está listo');
  });
  it('en producción sin RATE_LIMIT_SECRET: 503', async () => {
    vi.stubEnv('RATE_LIMIT_SECRET', '');
    vi.stubEnv('NODE_ENV', 'production');
    expect((await login(ctx('/api/auth/login').api)).status).toBe(503);
  });
});

describe('GET /api/auth/callback', () => {
  it('cuenta permitida: crea sesión, cookie __Host-session y redirige a /admin; borra la cookie oauth con sus atributos', async () => {
    const c = cb();
    const res = await callback(c.api);
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/admin');
    expect(c.jar.sets[0]).toMatchObject({ name: '__Host-session', options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } });
    expect(c.jar.deletes[0]).toEqual({ name: '__Host-oauth', options: { path: '/', secure: true, httpOnly: true, sameSite: 'lax' } });
    expect(await sessions()).toBe(1);
    const stored = JSON.stringify(await t.db.query('SELECT * FROM sessions'));
    expect(stored).not.toContain(c.jar.sets[0]!.value);
  });

  it('tras el login redirige a la ruta guardada en __Host-desde y borra esa cookie', async () => {
    const c = cb({ cookies: { '__Host-oauth': `${state}.${verifier}`, '__Host-desde': '/admin/eventos/12' } });
    const res = await callback(c.api);
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/admin/eventos/12');
    expect(c.jar.deletes.map((d) => d.name)).toContain('__Host-desde');
  });
  it('una cookie __Host-desde inválida (open redirect) o ausente lleva al Inicio', async () => {
    for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', '/admin/../x', '/admin%2f..%2fx', '/administrador', '']) {
      const res = await callback(cb({ cookies: { '__Host-oauth': `${state}.${verifier}`, '__Host-desde': bad } }).api);
      expect(res.headers.get('Location'), bad).toBe('/admin');
      await t.pg.exec('TRUNCATE sessions, rate_limits, audit_log');
    }
  });
  it('si el login falla no redirige a ningún lado', async () => {
    h.claims = 'throw';
    const res = await callback(cb({ cookies: { '__Host-oauth': `${state}.${verifier}`, '__Host-desde': '/admin/eventos' } }).api);
    expect(res.headers.get('Location')).toBeNull();
  });

  it('si el login falla, la cookie __Host-desde también se borra con sus atributos', async () => {
    h.claims = 'throw';
    const c = cb({ cookies: { '__Host-oauth': `${state}.${verifier}`, '__Host-desde': '/admin/eventos' } });
    expect((await callback(c.api)).status).toBe(403);
    expect(c.jar.deletes.find((d) => d.name === '__Host-desde')).toEqual({ name: '__Host-desde', options: { path: '/', secure: true, httpOnly: true, sameSite: 'lax' } });
  });
  it('en localhost http la cookie del destino es desde, sin Secure, y se usa y se borra', async () => {
    const local = ctx(`/api/auth/callback?code=abc&state=${state}`, { cookies: { oauth: `${state}.${verifier}`, desde: '/admin/eventos/12' } });
    (local.api as { url: URL }).url = new URL(`http://localhost:4321/api/auth/callback?code=abc&state=${state}`);
    const res = await callback(local.api);
    expect(res.headers.get('Location')).toBe('/admin/eventos/12');
    expect(local.jar.deletes.find((d) => d.name === 'desde')).toEqual({ name: 'desde', options: { path: '/', secure: false, httpOnly: true, sameSite: 'lax' } });
  });
  it('400: "Intentar de nuevo" conserva el destino válido; uno inválido o ausente deja el login a secas', async () => {
    const link = async (desde?: string) => {
      const cookies: Record<string, string> = { '__Host-oauth': `${state}.${verifier}` };
      if (desde !== undefined) cookies['__Host-desde'] = desde;
      const res = await callback(cb({ cookies }, 'code=abc&state=otro').api);
      expect(res.status).toBe(400);
      return res.text();
    };
    expect(await link('/admin/eventos/12')).toContain('href="/api/auth/login?desde=%2Fadmin%2Feventos%2F12"');
    for (const bad of [undefined, '//evil.com', 'https://evil.com', '/admin/../x']) {
      const html = await link(bad);
      expect(html, String(bad)).toContain('href="/api/auth/login"');
      expect(html).not.toContain('evil');
    }
  });
  it('429: "Intentar de nuevo" conserva el destino', async () => {
    for (let i = 0; i < 10; i++) await callback(cb({}, 'code=abc&state=mal').api);
    const res = await callback(cb({ cookies: { '__Host-oauth': `${state}.${verifier}`, '__Host-desde': '/admin/textos/portada' } }).api);
    expect(res.status).toBe(429);
    expect(await res.text()).toContain('href="/api/auth/login?desde=%2Fadmin%2Ftextos%2Fportada"');
  });

  it('el verificador PKCE de la cookie llega al intercambio', async () => {
    const spy = vi.fn();
    h.exchange = spy;
    await callback(cb().api);
    expect(spy).toHaveBeenCalledWith('abc', verifier);
  });

  it('403 uniforme: fuera de la lista, no verificada y falla de Google dan la misma respuesta, sin sesión', async () => {
    const bodies: string[] = [];
    for (const claims of [goodClaims({ email: 'intrusa@example.com' }), goodClaims({ email_verified: false }), goodClaims({ iss: 'https://evil.example' }), 'throw']) {
      h.claims = claims;
      const res = await callback(cb().api);
      expect(res.status).toBe(403);
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).not.toContain('intrusa');
    expect(await sessions()).toBe(0);
  });

  it('state inválido o cookie ausente: 400, sin intercambio ni sesión, y la cookie oauth se borra igual', async () => {
    const spy = vi.fn();
    h.exchange = spy;
    const bad = cb({}, 'code=abc&state=otro');
    expect((await callback(bad.api)).status).toBe(400);
    expect(bad.jar.deletes[0]!.options).toEqual({ path: '/', secure: true, httpOnly: true, sameSite: 'lax' });
    expect((await callback(ctx(`/api/auth/callback?code=abc&state=${state}`).api)).status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
    expect(await sessions()).toBe(0);
  });

  it('en localhost http las cookies son oauth/session sin Secure', async () => {
    const local = ctx(`/api/auth/callback?code=abc&state=${state}`, { cookies: { oauth: `${state}.${verifier}` } });
    (local.api as { url: URL }).url = new URL(`http://localhost:4321/api/auth/callback?code=abc&state=${state}`);
    const res = await callback(local.api);
    expect(res.status).toBe(302);
    expect(local.jar.sets[0]).toMatchObject({ name: 'session', options: { secure: false, httpOnly: true, sameSite: 'lax' } });
    expect(local.jar.deletes[0]).toEqual({ name: 'oauth', options: { path: '/', secure: false, httpOnly: true, sameSite: 'lax' } });
  });

  it('rate limit: la 11.ª request de la misma IP en un minuto da 429 con Retry-After', async () => {
    for (let i = 0; i < 10; i++) await callback(cb({}, 'code=abc&state=mal').api);
    const res = await callback(cb().api);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
  });
});

// Los handlers se ejecutan detrás del guard, como en producción.
const viaGuard = async (path: string, handler: (c: never) => Promise<Response> | Response, o: Parameters<typeof ctx>[1] = {}) => {
  const c = ctx(path, o);
  const api = c.api as unknown as GuardContext & Record<string, unknown>;
  const res = await guard(api, { db: t.db, env: process.env as Record<string, string> }, async () => handler(c.api));
  return { res, c };
};

describe('POST /api/auth/logout', () => {
  it('exige Origin: sin él o cruzado da 403 y la sesión sigue viva', async () => {
    const s = await createSession(t.db, 'ana@example.com', new Date());
    for (const origin of [null, 'https://evil.example']) {
      const { res } = await viaGuard('/api/auth/logout', logout, { method: 'POST', origin, cookies: { '__Host-session': s.token } });
      expect(res.status).toBe(403);
    }
    expect(await sessions()).toBe(1);
  });

  it('con Origin correcto borra la fila, la cookie (con atributos) y audita', async () => {
    const s = await createSession(t.db, 'ana@example.com', new Date());
    const { res, c } = await viaGuard('/api/auth/logout', logout, { method: 'POST', cookies: { '__Host-session': s.token } });
    expect(res.status).toBe(303);
    expect(await sessions()).toBe(0);
    expect(c.jar.deletes[0]).toEqual({ name: '__Host-session', options: { path: '/', secure: true, httpOnly: true, sameSite: 'lax' } });
    expect((await t.db.query<{ action: string }>('SELECT action FROM audit_log')).map((r) => r.action)).toEqual(['logout']);
  });

  it('sin sesión o con basura no falla', async () => {
    expect((await viaGuard('/api/auth/logout', logout, { method: 'POST' })).res.status).toBe(303);
    expect((await viaGuard('/api/auth/logout', logout, { method: 'POST', cookies: { '__Host-session': 'basura' } })).res.status).toBe(303);
  });
});

describe('POST /api/admin/sessions/revoke-all', () => {
  const path = '/api/admin/sessions/revoke-all';
  it('sin sesión: 401; con Origin cruzado: 403', async () => {
    expect((await viaGuard(path, revokeAll, { method: 'POST' })).res.status).toBe(401);
    const s = await createSession(t.db, 'ana@example.com', new Date());
    expect((await viaGuard(path, revokeAll, { method: 'POST', origin: 'https://evil.example', cookies: { '__Host-session': s.token } })).res.status).toBe(403);
    expect(await sessions()).toBe(1);
  });

  it('con sesión borra todas las de la usuaria (no las de otras), limpia la cookie y audita', async () => {
    const a = await createSession(t.db, 'ana@example.com', new Date());
    await createSession(t.db, 'ana@example.com', new Date());
    await createSession(t.db, 'vivi@example.com', new Date());
    vi.stubEnv('ADMIN_EMAILS', 'ana@example.com,vivi@example.com');
    const { res, c } = await viaGuard(path, revokeAll, { method: 'POST', cookies: { '__Host-session': a.token } });
    expect(res.status).toBe(303);
    expect(await t.db.query('SELECT email FROM sessions')).toEqual([{ email: 'vivi@example.com' }]);
    expect(c.jar.deletes.map((d) => d.name)).toContain('__Host-session');
    const row = (await t.db.query<{ action: string; detail: { count: number } }>('SELECT action, detail FROM audit_log'))[0]!;
    expect(row).toMatchObject({ action: 'revoke_all_sessions', detail: { count: 2 } });
    expect(hashToken(a.token)).toHaveLength(64);
  });
});

describe('POST /api/admin/sessions/revoke-all-global', () => {
  const path = '/api/admin/sessions/revoke-all-global';
  beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', 'ana@example.com,vivi@example.com'); });

  it('sin sesión: 401; con Origin cruzado: 403; GET no está permitido', async () => {
    expect((await viaGuard(path, revokeAllGlobal, { method: 'POST' })).res.status).toBe(401);
    const s = await createSession(t.db, 'ana@example.com', new Date());
    expect((await viaGuard(path, revokeAllGlobal, { method: 'POST', origin: 'https://evil.example', cookies: { '__Host-session': s.token } })).res.status).toBe(403);
    expect(await sessions()).toBe(1);
    expect((revokeAllGlobal as unknown as { GET?: unknown }).GET).toBeUndefined();
  });

  it('borra las sesiones de TODAS las personas (también la propia), limpia la cookie y audita solo totales', async () => {
    const a = await createSession(t.db, 'ana@example.com', new Date());
    await createSession(t.db, 'ana@example.com', new Date());
    await createSession(t.db, 'vivi@example.com', new Date());
    const { res, c } = await viaGuard(path, revokeAllGlobal, { method: 'POST', cookies: { '__Host-session': a.token } });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/es/');
    expect(await sessions()).toBe(0);
    expect(c.jar.deletes.map((d) => d.name)).toContain('__Host-session');
    const rows = await t.db.query<{ actor: string; action: string; detail: unknown }>('SELECT actor, action, detail FROM audit_log');
    expect(rows).toEqual([{ actor: 'ana@example.com', action: 'revoke_all_sessions_global', detail: { count: 3, people: 2 } }]);
    expect(JSON.stringify(rows)).not.toContain('vivi@');
  });

  it('con Accept: application/json responde los totales', async () => {
    const a = await createSession(t.db, 'ana@example.com', new Date());
    await createSession(t.db, 'vivi@example.com', new Date());
    const c = ctx(path, { method: 'POST', cookies: { '__Host-session': a.token } });
    (c.api as { request: Request }).request = new Request(ORIGIN + path, { method: 'POST', headers: { origin: ORIGIN, accept: 'application/json' } });
    const res = await guard(c.api as never, { db: t.db, env: process.env as Record<string, string> }, async () => revokeAllGlobal(c.api as never));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessions: 2, people: 2 });
  });
});
