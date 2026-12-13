import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guard, isGuardedPath, normalizePath, type GuardContext } from '../src/lib/guard';
import { createSession, hashToken } from '../src/lib/session';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec('TRUNCATE sessions, rate_limits, audit_log'); });

const ORIGIN = 'https://visanvi.example';
const now = new Date('2026-12-13T12:00:00Z');
const env = { ADMIN_EMAILS: 'ana@example.com,vivi@example.com' };

async function run(path: string, o: { method?: string; origin?: string | null; token?: string; env?: Record<string, string>; db?: typeof t.db | null; at?: Date } = {}) {
  const method = o.method ?? 'GET';
  const url = new URL(ORIGIN + path);
  const headers: Record<string, string> = {};
  if (o.origin !== null && (o.origin !== undefined || method !== 'GET')) headers.origin = o.origin ?? ORIGIN;
  const jar = fakeJar(o.token ? { '__Host-session': o.token } : {});
  const ctx: GuardContext = { request: new Request(url, { method, headers }), url, cookies: jar.jar, locals: {} };
  const next = vi.fn(async () => new Response('ok', { status: 200 }));
  const response = await guard(ctx, { db: o.db === undefined ? t.db : o.db, env: o.env ?? env, now: () => o.at ?? now }, next);
  return { response, next, ctx, jar };
}

describe('rutas protegidas', () => {
  it('las rutas públicas retornan de inmediato sin tocar base, cookies ni cabeceras', async () => {
    for (const p of ['/', '/es/', '/es/privacidad', '/404', '/og.png', '/_astro/x.css', '/robots.txt', '/administracion', '/apiary', '/es/admin']) {
      const { response, next } = await run(p, { db: null });
      expect(next).toHaveBeenCalledOnce();
      expect(response.headers.get('Cache-Control')).toBeNull();
    }
  });

  it('sin sesión: /api/admin/* responde 401 JSON y /admin redirige al login', async () => {
    const cases: [string, string, number][] = [
      ['GET', '/api/admin/sessions', 401], ['POST', '/api/admin/sessions/revoke-all', 401], ['POST', '/api/admin/events', 401],
      ['PUT', '/api/admin/events/1', 401], ['DELETE', '/api/admin/media/1', 401], ['GET', '/api/cron/daily', 401], ['GET', '/api', 401],
      ['GET', '/admin', 302], ['GET', '/admin/', 302], ['GET', '/admin/eventos', 302], ['POST', '/admin/eventos', 303],
    ];
    for (const [method, path, status] of cases) {
      const { response, next } = await run(path, { method });
      expect([method, path, response.status]).toEqual([method, path, status]);
      expect(next).not.toHaveBeenCalled();
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      if (status === 401) expect(await response.json()).toEqual({ error: 'unauthorized' });
      else expect(response.headers.get('Location')).toBe('/api/auth/login');
    }
  });

  it('no se puede esquivar con mayúsculas, codificación, barras o ..', async () => {
    for (const p of ['/%61dmin', '/%2561dmin', '/ADMIN', '/Api/admin/x', '//admin', '/admin//x', '/x/../admin', '/%2e%2e/admin', '/api%2Fadmin', '/admin%2F', '/%E0%A4%A', '/\\admin']) {
      expect(isGuardedPath(p), p).toBe(true);
      const { next } = await run(p);
      expect(next, p).not.toHaveBeenCalled();
    }
    expect(normalizePath('/%E0%A4%A')).toBeNull();
  });

  it('sin base configurada (o con cookie basura) tampoco hay acceso', async () => {
    expect((await run('/admin', { db: null })).response.status).toBe(302);
    const s = await createSession(t.db, 'ana@example.com', now);
    expect((await run('/api/admin/x', { db: null, token: s.token })).response.status).toBe(401);
    const junk = await run('/api/admin/x', { token: 'basura' });
    expect(junk.response.status).toBe(401);
    expect(junk.jar.deleted).toContain('__Host-session');
  });

  it('con sesión válida pasa, deja locals.user y marca no-store + noindex', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    const { response, next, ctx } = await run('/admin', { token: s.token });
    expect(next).toHaveBeenCalledOnce();
    expect(ctx.locals.user).toEqual({ email: 'ana@example.com', tokenHash: hashToken(s.token) });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
  });

  it('las rutas del login pasan sin sesión', async () => {
    for (const p of ['/api/auth/login', '/api/auth/callback']) expect((await run(p)).next).toHaveBeenCalledOnce();
    expect((await run('/api/auth/logout', { method: 'POST' })).next).toHaveBeenCalledOnce();
  });

  it('sesión vencida: 401', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    const r = await run('/api/admin/x', { token: s.token, at: new Date(now.getTime() + 31 * 24 * 3600 * 1000) });
    expect(r.response.status).toBe(401);
  });
});

describe('allowlist en cada request', () => {
  it('quitar el email corta una sesión viva y todas las de ese email', async () => {
    const a = await createSession(t.db, 'ana@example.com', now);
    const a2 = await createSession(t.db, 'ana@example.com', now);
    expect((await run('/api/admin/x', { token: a.token })).next).toHaveBeenCalledOnce();

    const after = { ADMIN_EMAILS: 'vivi@example.com' };
    const cut = await run('/api/admin/x', { token: a.token, env: after });
    expect(cut.response.status).toBe(401);
    expect(cut.next).not.toHaveBeenCalled();
    expect(await t.db.query('SELECT 1 FROM sessions WHERE email = $1', ['ana@example.com'])).toEqual([]);
    expect((await t.db.query<{ action: string }>('SELECT action FROM audit_log')).map((r) => r.action)).toContain('session_cut');
    // aunque se vuelva a agregar el email, la sesión ya no existe
    expect((await run('/api/admin/x', { token: a2.token })).response.status).toBe(401);
  });

  it('lista vaciada: nadie pasa', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    expect((await run('/admin', { token: s.token, env: { ADMIN_EMAILS: '' } })).response.status).toBe(302);
  });
});

describe('CSRF y rate limit de mutaciones', () => {
  it('POST con Origin cruzado o ausente se rechaza con 403, aun con sesión válida', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    for (const origin of ['https://evil.example', 'null', null]) {
      const r = await run('/api/admin/sessions/revoke-all', { method: 'POST', token: s.token, origin });
      expect(r.response.status).toBe(403);
      expect(r.next).not.toHaveBeenCalled();
    }
    expect((await run('/api/auth/logout', { method: 'POST', origin: 'https://evil.example' })).response.status).toBe(403);
    expect((await run('/api/admin/x', { method: 'POST', token: s.token })).next).toHaveBeenCalledOnce();
  });

  it('mutaciones: 60 por minuto y por sesión; GET no cuenta; otra sesión no se afecta', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    const other = await createSession(t.db, 'vivi@example.com', now);
    for (let i = 0; i < 5; i++) await run('/api/admin/x', { token: s.token });
    for (let i = 0; i < 60; i++) expect((await run('/api/admin/x', { method: 'POST', token: s.token })).response.status).toBe(200);
    const blocked = await run('/api/admin/x', { method: 'POST', token: s.token });
    expect(blocked.response.status).toBe(429);
    expect(Number(blocked.response.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await run('/api/admin/x', { method: 'POST', token: other.token })).response.status).toBe(200);
    expect((await run('/api/admin/x', { token: s.token })).response.status).toBe(200);
    const later = await run('/api/admin/x', { method: 'POST', token: s.token, at: new Date(now.getTime() + 61_000) });
    expect(later.response.status).toBe(200);
  });
});

describe('cookie al deslizar', () => {
  it('renueva la cookie cuando se extiende la sesión', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    const r = await run('/admin', { token: s.token, at: new Date(now.getTime() + 24 * 3600 * 1000) });
    expect(r.jar.sets.map((c) => c.name)).toEqual(['__Host-session']);
  });
});
