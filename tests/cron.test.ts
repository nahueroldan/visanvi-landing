import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeEqual } from '../src/lib/auth';
import { purgeAll, purgeDeletedEvents } from '../src/lib/purge';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown, queries: 0 }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));
vi.mock('../src/lib/auth', async (orig) => {
  const real = await orig<typeof import('../src/lib/auth')>();
  return { ...real, safeEqual: vi.fn(real.safeEqual) };
});

import { GET as cron } from '../src/pages/api/cron/daily';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => {
  t = await createTestDb();
  // La base que ve el endpoint cuenta las consultas: un rechazo no debe tocarla
  h.db = { query: async (text: string, params?: unknown[]) => { h.queries++; return t.db.query(text, params); } };
});
afterAll(async () => { await t.pg.close(); });

const SECRET = 'cron-secret-value-0123456789';
const HOOK = 'https://api.vercel.com/v1/integrations/deploy/prj_x/secret-token-123';
const ok = () => vi.fn(async () => new Response('{}', { status: 201 }));

beforeEach(async () => {
  await t.pg.exec(`TRUNCATE events, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = true, last_change_at = now() - interval '1 hour', last_publish_at = NULL`);
  h.queries = 0;
  vi.mocked(safeEqual).mockClear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv('CRON_SECRET', SECRET);
  vi.stubEnv('DEPLOY_HOOK_URL', HOOK);
});

const call = (auth?: string, method = 'GET') =>
  cron({ request: new Request('https://visanvi.example/api/cron/daily', { method, headers: auth === undefined ? {} : { authorization: auth } }) } as never);
const count = async (from: string, where = "true") => Number((await t.db.query<{ n: string }>(`SELECT count(*) AS n FROM ${from} WHERE ${where}`))[0]!.n);

describe('GET /api/cron/daily: autenticación', () => {
  it('sin CRON_SECRET configurado responde 503, aunque llegue un Bearer vacío', async () => {
    for (const v of ['', undefined as unknown as string]) {
      vi.stubEnv('CRON_SECRET', v);
      for (const auth of [undefined, 'Bearer ', 'Bearer', `Bearer ${SECRET}`]) {
        const res = await call(auth);
        expect([String(v), String(auth), res.status]).toEqual([String(v), String(auth), 503]);
      }
    }
    expect(h.queries).toBe(0);
  });

  it('secreto ausente, incorrecto o mal formado: 401 sin tocar la base ni el hook', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    const bad = [undefined, '', 'Bearer', 'Bearer ', 'Bearer wrong', `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(0, -1)}`, SECRET, `bearer ${SECRET}`, `Basic ${SECRET}`, `Bearer  ${SECRET}`, `Bearer ${SECRET.toUpperCase()}`];
    for (const auth of bad) {
      const res = await call(auth);
      expect([String(auth), res.status]).toEqual([String(auth), 401]);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(h.queries).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });

  it('compara con safeEqual (hash + timingSafeEqual): largos distintos no lanzan ni filtran', async () => {
    await call('Bearer wrong');
    expect(safeEqual).toHaveBeenCalledWith('Bearer wrong', `Bearer ${SECRET}`);
    const real = (await vi.importActual<typeof import('../src/lib/auth')>('../src/lib/auth')).safeEqual;
    expect(real('a', 'abcdef')).toBe(false);
    expect(real('', 'x')).toBe(false);
    expect(real(`Bearer ${SECRET}`, `Bearer ${SECRET}`)).toBe(true);
  });

  it('con el secreto correcto: 200', async () => {
    vi.stubGlobal('fetch', ok());
    expect((await call(`Bearer ${SECRET}`)).status).toBe(200);
  });
});

describe('GET /api/cron/daily: trabajo', () => {
  it('purga, dispara el deploy (siempre, aunque no haya cambios) y responde el resumen', async () => {
    await t.pg.exec(`UPDATE site_state SET dirty = false`);
    const f = ok();
    vi.stubGlobal('fetch', f);
    const res = await call(`Bearer ${SECRET}`);
    expect(await res.json()).toEqual({ purged: { events: 0, media: 0, orphan_blobs: 0, rate_limits: 0, sessions: 0, form_tokens: 0, audit_log: 0, blob_errors: 0 }, purge_ok: true, publish: 'published' });
    expect(f).toHaveBeenCalledOnce();
    expect((await t.db.query<{ actor: string; action: string }>('SELECT actor, action FROM audit_log'))).toEqual([{ actor: 'cron', action: 'publish' }, { actor: 'cron', action: 'cron_run' }]);
  });

  it('respeta el cooldown: una segunda llamada seguida no dispara otro deploy', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    await call(`Bearer ${SECRET}`);
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect((await res.json()).publish).toBe('cooldown');
    expect(f).toHaveBeenCalledOnce();
  });

  it('sin deploy hook igual purga y lo informa; con hook caído responde 502 y conserva dirty', async () => {
    await t.pg.exec(`INSERT INTO events (id, type, title, date, start_time, place, status, deleted_at) VALUES ('viejo','taller','V','2026-01-01','10:00','L','deleted', now() - interval '40 days')`);
    vi.stubEnv('DEPLOY_HOOK_URL', '');
    let res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ purged: { events: 1 }, publish: 'not_configured' });
    expect(await count('events')).toBe(0);

    vi.stubEnv('DEPLOY_HOOK_URL', HOOK);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(502);
    expect((await res.json()).publish).toBe('hook_failed');
    expect((await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty).toBe(true);
  });

  it('si la purga falla igual reconstruye el sitio', async () => {
    const real = h.db as { query: (t: string, p?: unknown[]) => Promise<unknown[]> };
    h.db = { query: async (text: string, params?: unknown[]) => { if (/DELETE FROM events/.test(text)) throw new Error('boom'); return real.query(text, params); } };
    const f = ok();
    vi.stubGlobal('fetch', f);
    try {
      const body = await (await call(`Bearer ${SECRET}`)).json();
      expect(body).toMatchObject({ purged: null, purge_ok: false, publish: 'published' });
      expect(f).toHaveBeenCalledOnce();
    } finally { h.db = real; }
  });
});

describe('purga', () => {
  const now = new Date();
  it('borra solo lo viejo y no toca filas recientes ni de otros estados', async () => {
    await t.pg.exec(`
      INSERT INTO events (id, type, title, date, start_time, place, status, deleted_at) VALUES
        ('borrado-31d','taller','a','2026-01-01','10:00','L','deleted', now() - interval '31 days'),
        ('borrado-29d','taller','b','2026-01-01','10:00','L','deleted', now() - interval '29 days'),
        ('borrado-ayer','taller','c','2026-01-01','10:00','L','deleted', now() - interval '1 day');
      INSERT INTO events (id, type, title, date, start_time, place, status) VALUES
        ('publicado-viejo','taller','d','2020-01-01','10:00','L','published'),
        ('borrador-viejo','taller','e','2020-01-01','10:00','L','draft');
      INSERT INTO form_tokens (token_hash, created_at) VALUES ('viejo', now() - interval '8 days'), ('reciente', now() - interval '1 day');
      INSERT INTO rate_limits (key, window_start, count) VALUES ('viejo', now() - interval '2 hours', 1), ('reciente', now() - interval '5 minutes', 1);
      INSERT INTO sessions (token_hash, email, expires_at, absolute_expires_at) VALUES
        ('vencida', 'a@x.test', now() - interval '1 day', now() + interval '10 days'),
        ('tope', 'a@x.test', now() + interval '10 days', now() - interval '1 day'),
        ('viva', 'a@x.test', now() + interval '10 days', now() + interval '20 days');`);
    expect(await purgeAll(t.db, now)).toEqual({ events: 1, media: 0, orphan_blobs: 0, rate_limits: 1, sessions: 2, form_tokens: 1, audit_log: 0, blob_errors: 0 });
    expect((await t.db.query<{ id: string }>('SELECT id FROM events ORDER BY id')).map((r) => r.id)).toEqual(['borrado-29d', 'borrado-ayer', 'borrador-viejo', 'publicado-viejo']);
    expect((await t.db.query<{ key: string }>('SELECT key FROM rate_limits')).map((r) => r.key)).toEqual(['reciente']);
    expect((await t.db.query<{ token_hash: string }>('SELECT token_hash FROM sessions')).map((r) => r.token_hash)).toEqual(['viva']);
    expect((await t.db.query<{ token_hash: string }>('SELECT token_hash FROM form_tokens')).map((r) => r.token_hash)).toEqual(['reciente']);
    expect(await purgeAll(t.db, now)).toEqual({ events: 0, media: 0, orphan_blobs: 0, rate_limits: 0, sessions: 0, form_tokens: 0, audit_log: 0, blob_errors: 0 }); // idempotente
  });

  it('la retención es configurable y un borrado sin fecha nunca se purga', async () => {
    await t.pg.exec(`INSERT INTO events (id, type, title, date, start_time, place, status, deleted_at) VALUES
      ('a','taller','a','2026-01-01','10:00','L','deleted', now() - interval '8 days'), ('b','taller','b','2026-01-01','10:00','L','deleted', NULL)`);
    expect(await purgeDeletedEvents(t.db, now, 7)).toBe(1);
    expect(await count('events', `id = 'b'`)).toBe(1);
  });

  it('el cron deja una auditoría "purge" cuando borró eventos', async () => {
    await t.pg.exec(`INSERT INTO events (id, type, title, date, start_time, place, status, deleted_at) VALUES ('v','taller','V','2026-01-01','10:00','L','deleted', now() - interval '40 days')`);
    vi.stubGlobal('fetch', ok());
    await call(`Bearer ${SECRET}`);
    expect((await t.db.query<{ action: string; detail: unknown }>('SELECT action, detail FROM audit_log ORDER BY id')).map((r) => r.action)).toEqual(['purge', 'publish', 'cron_run']);
  });
});
