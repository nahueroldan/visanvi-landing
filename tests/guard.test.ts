import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guard, isCronPath, isGuardedPath, normalizePath, type GuardContext } from '../src/lib/guard';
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

async function run(path: string, o: { method?: string; origin?: string | null; token?: string; env?: Record<string, string>; db?: typeof t.db | null; at?: Date; pattern?: string } = {}) {
  const method = o.method ?? 'GET';
  const url = new URL(ORIGIN + path);
  const headers: Record<string, string> = {};
  if (o.origin !== null && (o.origin !== undefined || method !== 'GET')) headers.origin = o.origin ?? ORIGIN;
  const jar = fakeJar(o.token ? { '__Host-session': o.token } : {});
  const ctx: GuardContext = { request: new Request(url, { method, headers }), url, routePattern: o.pattern, cookies: jar.jar, locals: {} };
  const next = vi.fn(async () => new Response('ok', { status: 200 }));
  const response = await guard(ctx, { db: o.db === undefined ? t.db : o.db, env: o.env ?? env, now: () => o.at ?? now }, next);
  return { response, next, ctx, jar };
}

describe('rutas protegidas', () => {
  it('las rutas públicas retornan de inmediato sin tocar base, cookies ni cabeceras', async () => {
    for (const p of ['/', '/es/', '/es/privacidad', '/404', '/og.png', '/_astro/x.css', '/robots.txt', '/administracion', '/apiary', '/es/admin']) {
      const { response, next } = await run(p, { db: null, pattern: p === '/es/' ? '/es' : p });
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
      if (status === 401) expect(await response.json()).toEqual({ error: 'unauthorized', message: 'Tu sesión se cerró. Entrá de nuevo para seguir.', login: '/api/auth/login' });
      else expect(response.headers.get('Location')).toBe(method === 'GET' ? `/api/auth/login?desde=${encodeURIComponent(path)}` : '/api/auth/login'); // un POST sin Referer: login a secas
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
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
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

describe('bypass por rutas codificadas con rutas dinámicas reales', () => {
  // Astro enruta con decodeURI (no decodifica %2F): estas URLs llegan a una ruta dinámica con el patrón de abajo.
  const vectors: [string, string, string][] = [
    ['hacia /api/auth/login', '/api/admin/events/x%2F..%2F..%2F..%2Fauth%2Flogin', '/api/admin/events/[id]'],
    ['hacia /api/auth/callback', '/api/admin/events/x%2F..%2F..%2F..%2Fauth%2Fcallback', '/api/admin/events/[id]'],
    ['hacia /es (pública)', '/api/admin/events/x%2F..%2F..%2F..%2F..%2Fes', '/api/admin/events/[id]'],
    ['doble codificación', '/api/admin/events/x%252F..%252F..%252Fauth%252Flogin', '/api/admin/events/[id]'],
    ['%2f en minúscula', '/api/admin/events/x%2f..%2f..%2f..%2fes', '/api/admin/events/[id]'],
    ['%5C (barra invertida)', '/api/admin/events/x%5C..%5C..%5Cauth%5Clogin', '/api/admin/events/[id]'],
    ['punto codificado', '/api/admin/events/%2e%2e/%2e%2e/auth/login', '/api/admin/events/[id]'],
    ['segmentos .. literales', '/api/admin/events/x/../../auth/login', '/api/admin/events/[id]'],
    ['/admin/[...slug] hacia /es', '/admin/x%2F..%2F..%2Fes', '/admin/[...slug]'],
    ['/admin/[...slug] hacia login', '/admin/x%2F..%2F..%2Fapi%2Fauth%2Flogin', '/admin/[...slug]'],
    ['mayúsculas', '/API/ADMIN/events/X%2F..%2F..%2FAUTH%2FLOGIN', '/api/admin/events/[id]'],
    ['barra invertida', '/admin\\x%5c..%5c..%5ces', '/admin/[...slug]'],
    ['sin patrón (no clasificable)', '/api/admin/events/x%2F..%2F..%2F..%2Fauth%2Flogin', ''],
  ];
  for (const method of ['GET', 'POST']) {
    for (const [name, path, pattern] of vectors) {
      it(`${method} ${name}: nunca llega a next() sin sesión`, async () => {
        const { response, next } = await run(path, { method, pattern: pattern || undefined });
        expect(next).not.toHaveBeenCalled();
        expect([302, 303, 400, 401, 403]).toContain(response.status);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
      });
    }
  }

  it('las evasiones se rechazan con 400, también con sesión válida', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    const r = await run('/api/admin/events/x%2F..%2F..%2F..%2Fes', { token: s.token, pattern: '/api/admin/events/[id]' });
    expect(r.response.status).toBe(400);
    expect(r.next).not.toHaveBeenCalled();
  });

  it('una ruta dinámica legítima con sesión sí pasa; sin sesión da 401', async () => {
    const s = await createSession(t.db, 'ana@example.com', now);
    expect((await run('/api/admin/events/abc-1', { token: s.token, pattern: '/api/admin/events/[id]' })).next).toHaveBeenCalledOnce();
    expect((await run('/api/admin/events/abc-1', { pattern: '/api/admin/events/[id]' })).response.status).toBe(401);
    expect((await run('/admin/eventos/nuevo', { pattern: '/admin/[...slug]' })).response.status).toBe(302);
  });

  it('imita a Astro: url.pathname decodificado, request.url crudo con %5C y routePattern dinámico: 400', async () => {
    const make = (pattern: string | undefined) => {
      const url = new URL(`${ORIGIN}/api/auth/login`); // lo que deja Astro tras decodeURI
      const request = new Request(`${ORIGIN}/api/admin/events/x%5C..%5C..%5Cauth%5Clogin`);
      const ctx: GuardContext = { request, url, routePattern: pattern, cookies: fakeJar().jar, locals: {} };
      const next = vi.fn(async () => new Response('ok'));
      return { ctx, next };
    };
    for (const pattern of ['/api/admin/events/[id]', '/es', '/404', undefined]) {
      const { ctx, next } = make(pattern);
      const res = await guard(ctx, { db: t.db, env, now: () => now }, next);
      expect([pattern, res.status]).toEqual([pattern, 400]);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it('sin routePattern todo se trata como protegido', async () => {
    expect(isGuardedPath('/es/', undefined)).toBe(true);
    expect((await run('/es/')).next).not.toHaveBeenCalled();
  });

  it('solo es pública la ruta cuyo patrón enrutado es exactamente el de login', async () => {
    expect((await run('/api/auth/login', { pattern: '/api/auth/login' })).next).toHaveBeenCalledOnce();
    expect((await run('/api/auth/login', { pattern: '/api/admin/events/[id]' })).response.status).toBe(401);
    expect((await run('/api/auth/callback', { pattern: '/api/[...rest]' })).response.status).toBe(401);
  });

  it('páginas públicas con su patrón siguen pasando sin tocar la base', async () => {
    for (const [p, pattern] of [['/es/', '/es'], ['/es/privacidad', '/es/privacidad'], ['/404', '/404'], ['/', '/']] as const) {
      const r = await run(p, { db: null, pattern });
      expect(r.next).toHaveBeenCalledOnce();
      expect(r.response.headers.get('Content-Security-Policy')).toBeNull();
    }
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

describe('cron diario: pasa por el guard solo con la ruta exacta', () => {
  const CRON = '/api/cron/daily';

  it('GET exacto con su patrón llega al endpoint sin sesión, ni base, y con las cabeceras del panel', async () => {
    const r = await run(CRON, { db: null, pattern: CRON });
    expect(r.next).toHaveBeenCalledOnce();
    expect(r.response.headers.get('Cache-Control')).toBe('no-store');
    expect(r.response.headers.get('X-Robots-Tag')).toBe('noindex');
    // la query no cambia la ruta
    expect((await run(`${CRON}?x=1`, { db: null, pattern: CRON })).next).toHaveBeenCalledOnce();
    expect(isCronPath('GET', CRON, CRON, CRON)).toBe(true);
  });

  it('el resto de /api/cron y las variantes siguen exigiendo sesión (401) o dan 400', async () => {
    const cases: [string, string, string | undefined, number][] = [
      ['barra final', `${CRON}/`, CRON, 401],
      ['mayúsculas', '/API/CRON/DAILY', undefined, 401],
      ['mayúsculas con patrón', '/api/cron/Daily', CRON, 401],
      ['sin patrón enrutado', CRON, undefined, 401],
      ['patrón de otra ruta', CRON, '/api/admin/events/[id]', 401],
      ['patrón comodín', CRON, '/api/[...rest]', 401],
      ['subruta', `${CRON}/x`, `${CRON}/[x]`, 401],
      ['prefijo', '/api/cron/daily2', '/api/cron/daily2', 401],
      ['otra tarea', '/api/cron/weekly', '/api/cron/weekly', 401],
      ['solo /api/cron', '/api/cron', '/api/cron', 401],
      ['%2f', '/api/cron%2fdaily', '/api/cron/[x]', 400],
      ['%2F al final', `${CRON}%2F`, CRON, 400],
      ['doble codificación', '/api/cron/%2564aily', '/api/cron/[x]', 400],
      ['punto codificado (el parser de URL lo normaliza a /api/daily)', '/api/cron/%2e%2e/daily', '/api/cron/[x]/daily', 401],
      ['barra invertida (el parser de URL la convierte en /)', '/api/cron\\daily', '/api/cron/[x]', 401],
      ['segmento ..', '/api/cron/../admin/x', '/api/admin/x', 401],
    ];
    for (const [name, path, pattern, status] of cases) {
      const r = await run(path, { pattern });
      expect([name, r.response.status]).toEqual([name, status]);
      expect(r.next).not.toHaveBeenCalled();
    }
  });

  it('una letra codificada (%64) no se hace pasar por la ruta del cron aunque Astro la decodifique', async () => {
    // url.pathname ya decodificado (como lo entrega Astro) pero la ruta cruda conserva %64
    const url = new URL(`${ORIGIN}${CRON}`);
    const request = new Request(`${ORIGIN}/api/cron/%64aily`);
    const ctx: GuardContext = { request, url, routePattern: CRON, cookies: fakeJar().jar, locals: {} };
    const next = vi.fn(async () => new Response('ok'));
    const res = await guard(ctx, { db: t.db, env, now: () => now }, next);
    expect(res.status).toBe(401);
    expect(next).not.toHaveBeenCalled();
    expect(isCronPath('GET', CRON, '/api/cron/%64aily', CRON)).toBe(false);
  });

  it('solo GET: POST, PUT, DELETE y HEAD no pasan sin sesión', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
      const r = await run(CRON, { method, pattern: CRON });
      expect([method, r.response.status]).toEqual([method, 401]);
      expect(r.next).not.toHaveBeenCalled();
    }
    // un POST con Origin cruzado ni siquiera llega a la sesión
    expect((await run(CRON, { method: 'POST', pattern: CRON, origin: 'https://evil.example' })).response.status).toBe(403);
  });

  it('el guard no mira el secreto: eso lo hace el endpoint (ver cron.test.ts)', async () => {
    const r = await run(CRON, { pattern: CRON });
    expect(r.next).toHaveBeenCalledOnce();
  });
});
