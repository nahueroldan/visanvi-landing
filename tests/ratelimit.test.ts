import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ipKey, purgeRateLimits, rateLimit } from '../src/lib/ratelimit';
import { createTestDb } from './helpers/pglite';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec('TRUNCATE rate_limits'); });

const t0 = new Date('2026-12-13T12:00:10Z');

describe('rate limit', () => {
  it('permite hasta el límite dentro de la ventana y bloquea el resto', async () => {
    for (let i = 1; i <= 3; i++) expect(await rateLimit(t.db, 'k', 3, 60, t0)).toMatchObject({ allowed: true, count: i });
    const blocked = await rateLimit(t.db, 'k', 3, 60, t0);
    expect(blocked).toMatchObject({ allowed: false, count: 4 });
    expect(blocked.retryAfterSeconds).toBe(50);
  });

  it('claves distintas no se mezclan', async () => {
    await rateLimit(t.db, 'a', 1, 60, t0);
    expect((await rateLimit(t.db, 'a', 1, 60, t0)).allowed).toBe(false);
    expect((await rateLimit(t.db, 'b', 1, 60, t0)).allowed).toBe(true);
  });

  it('al empezar la ventana siguiente se reinicia', async () => {
    for (let i = 0; i < 5; i++) await rateLimit(t.db, 'k', 3, 60, t0);
    expect((await rateLimit(t.db, 'k', 3, 60, t0)).allowed).toBe(false);
    expect(await rateLimit(t.db, 'k', 3, 60, new Date('2026-12-13T12:01:00Z'))).toMatchObject({ allowed: true, count: 1 });
  });

  it('purga las ventanas viejas y conserva las recientes', async () => {
    await rateLimit(t.db, 'k', 3, 60, new Date('2026-12-13T09:00:00Z'));
    await rateLimit(t.db, 'k', 3, 60, t0);
    await purgeRateLimits(t.db, t0);
    expect((await t.db.query('SELECT 1 FROM rate_limits')).length).toBe(1);
  });

  it('la clave de IP no guarda la IP en claro', () => {
    const k = ipKey('callback', '203.0.113.7');
    expect(k).toMatch(/^callback:[0-9a-f]{32}$/);
    expect(k).not.toContain('203.0.113.7');
  });
});
