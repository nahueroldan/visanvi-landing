import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  SESSION_ABSOLUTE_TTL_MS, SESSION_TTL_MS, clearSessionCookie, cookieOptions, createSession, deleteSession, deleteSessionsForEmail,
  getSession, hashToken, newToken, purgeExpiredSessions, sessionCookieName, setSessionCookie,
} from '../src/lib/session';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec('TRUNCATE sessions'); });

const t0 = new Date('2026-12-13T12:00:00Z');
const plus = (ms: number) => new Date(t0.getTime() + ms);
const DAY = 24 * 3600 * 1000;

describe('sesiones', () => {
  it('el token tiene 256 bits y es distinto cada vez', () => {
    const a = newToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newToken()).not.toBe(a);
  });

  it('se guarda el SHA-256 y nunca el token', async () => {
    const s = await createSession(t.db, 'ana@example.com', t0);
    const dump = JSON.stringify(await t.db.query('SELECT * FROM sessions'));
    expect(dump).toContain(hashToken(s.token));
    expect(dump).not.toContain(s.token);
    expect(hashToken(s.token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('se recupera por token y rechaza tokens inexistentes o con mal formato', async () => {
    const s = await createSession(t.db, 'ana@example.com', t0);
    expect(await getSession(t.db, s.token, plus(1000))).toMatchObject({ email: 'ana@example.com', tokenHash: hashToken(s.token) });
    expect(await getSession(t.db, newToken(), plus(1000))).toBeNull();
    expect(await getSession(t.db, "'; DROP TABLE sessions;--", plus(1000))).toBeNull();
    expect(await getSession(t.db, '', plus(1000))).toBeNull();
  });

  it('vence a los 30 días sin uso', async () => {
    const s = await createSession(t.db, 'ana@example.com', t0);
    expect(await getSession(t.db, s.token, plus(SESSION_TTL_MS - 1000))).not.toBeNull();
    // (la consulta anterior deslizó la expiración; usamos otra sesión para el límite exacto)
    const s2 = await createSession(t.db, 'vivi@example.com', t0);
    expect(await getSession(t.db, s2.token, plus(SESSION_TTL_MS + 1000))).toBeNull();
  });

  it('se desliza: usarla extiende 30 días, pero no escribe más de una vez cada 5 minutos', async () => {
    const s = await createSession(t.db, 'ana@example.com', t0);
    const early = await getSession(t.db, s.token, plus(60_000));
    expect(early?.refreshed).toBe(false);
    const later = await getSession(t.db, s.token, plus(10 * DAY));
    expect(later?.refreshed).toBe(true);
    expect(later?.expiresAt.getTime()).toBe(plus(10 * DAY + SESSION_TTL_MS).getTime());
    // a los 35 días del inicio seguiría viva gracias al deslizamiento
    expect(await getSession(t.db, s.token, plus(35 * DAY))).not.toBeNull();
  });

  it('tope absoluto de 90 días aunque se use todos los días', async () => {
    const s = await createSession(t.db, 'ana@example.com', t0);
    for (let d = 1; d <= 89; d++) expect(await getSession(t.db, s.token, plus(d * DAY))).not.toBeNull();
    const last = await getSession(t.db, s.token, plus(89 * DAY));
    expect(last?.expiresAt.getTime()).toBeLessThanOrEqual(plus(SESSION_ABSOLUTE_TTL_MS).getTime());
    expect(await getSession(t.db, s.token, plus(SESSION_ABSOLUTE_TTL_MS + 1000))).toBeNull();
  });

  it('revocar una sesión y revocar todas las de un email', async () => {
    const a = await createSession(t.db, 'ana@example.com', t0);
    const b = await createSession(t.db, 'ana@example.com', t0);
    const c = await createSession(t.db, 'vivi@example.com', t0);
    expect(await deleteSession(t.db, a.tokenHash)).toBe('ana@example.com');
    expect(await getSession(t.db, a.token, plus(1000))).toBeNull();
    expect(await deleteSessionsForEmail(t.db, 'ana@example.com')).toBe(1);
    expect(await getSession(t.db, b.token, plus(1000))).toBeNull();
    expect(await getSession(t.db, c.token, plus(1000))).not.toBeNull();
    expect(await deleteSession(t.db, a.tokenHash)).toBeNull();
  });

  it('purga las vencidas', async () => {
    await createSession(t.db, 'ana@example.com', t0);
    await createSession(t.db, 'vivi@example.com', plus(40 * DAY));
    await purgeExpiredSessions(t.db, plus(45 * DAY));
    expect((await t.db.query('SELECT email FROM sessions')).length).toBe(1);
  });
});

describe('cookie de sesión', () => {
  const prod = new URL('https://visanvi.example/admin');
  const dev = new URL('http://localhost:4321/admin');

  it('en producción usa __Host- con HttpOnly, Secure, Lax y Path=/ (sin Domain)', () => {
    const { jar, sets } = fakeJar();
    setSessionCookie(jar, prod, 'tok', plus(SESSION_TTL_MS), t0);
    expect(sets[0]!.name).toBe('__Host-session');
    expect(sets[0]!.options).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: SESSION_TTL_MS / 1000 });
    expect(sets[0]!.options).not.toHaveProperty('domain');
  });

  it('solo http sobre localhost relaja el nombre y Secure; un http no-loopback sigue siendo Secure', () => {
    expect(sessionCookieName(dev)).toBe('session');
    expect(cookieOptions(dev, 10).secure).toBe(false);
    expect(cookieOptions(dev, 10)).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
    const spoof = new URL('http://visanvi.example/admin');
    expect(sessionCookieName(spoof)).toBe('__Host-session');
    expect(cookieOptions(spoof, 10).secure).toBe(true);
    expect(sessionCookieName(new URL('http://localhost.evil.io/'))).toBe('__Host-session');
  });

  it('se borra con los mismos atributos', () => {
    const { jar, deleted, deletes } = fakeJar({ '__Host-session': 'x' });
    clearSessionCookie(jar, prod);
    expect(deleted).toEqual(['__Host-session']);
    expect(deletes[0]!.options).toEqual({ path: '/', secure: true, httpOnly: true, sameSite: 'lax' });
    const local = fakeJar({ session: 'x' });
    clearSessionCookie(local.jar, dev);
    expect(local.deletes[0]).toEqual({ name: 'session', options: { path: '/', secure: false, httpOnly: true, sameSite: 'lax' } });
  });
});
