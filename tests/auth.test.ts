import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError, completeLogin, isAllowed, normalizeEmail, packOauthCookie, parseAllowlist, unpackOauthCookie, verifyIdTokenClaims } from '../src/lib/auth';
import { hashToken } from '../src/lib/session';
import { CLIENT_ID, goodClaims } from './helpers/http';
import { createTestDb } from './helpers/pglite';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec('TRUNCATE sessions, rate_limits, audit_log'); });

const now = new Date('2026-12-13T12:00:00Z');
const env = { DEV: 'true', GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 's', DATABASE_URL: 'postgres://x', ADMIN_EMAILS: ' Ana@Example.com , vivi@example.com ,' };
const state = 'S'.repeat(22);
const verifier = 'V'.repeat(43);
const cookie = packOauthCookie(state, verifier);

const login = (over: Partial<Parameters<typeof completeLogin>[0]> = {}) =>
  completeLogin({
    db: t.db, env, now, ip: '203.0.113.7',
    query: { code: 'abc', state },
    oauthCookie: cookie,
    exchange: vi.fn(async () => goodClaims({}, now.getTime())),
    ...over,
  });
const sessionCount = async () => Number((await t.db.query<{ n: string }>('SELECT count(*) AS n FROM sessions'))[0]!.n);

describe('email y allowlist', () => {
  it('normaliza a minúsculas y recorta espacios', () => {
    expect(normalizeEmail('  Ana@Example.COM ')).toBe('ana@example.com');
  });
  it('parsea la lista separada por comas, ignorando vacíos', () => {
    expect([...parseAllowlist(env.ADMIN_EMAILS)]).toEqual(['ana@example.com', 'vivi@example.com']);
  });
  it('lista vacía o ausente: nadie entra', () => {
    expect(isAllowed('ana@example.com', '')).toBe(false);
    expect(isAllowed('ana@example.com', undefined)).toBe(false);
    expect(isAllowed('ana@example.com', ' , ,')).toBe(false);
  });
  it('compara sin distinguir mayúsculas y sin coincidencias parciales', () => {
    expect(isAllowed('ANA@example.com', env.ADMIN_EMAILS)).toBe(true);
    expect(isAllowed('xana@example.com', env.ADMIN_EMAILS)).toBe(false);
    expect(isAllowed('ana@example.com.evil.io', env.ADMIN_EMAILS)).toBe(false);
  });
});

describe('claims del id_token', () => {
  const ok = (c: unknown) => verifyIdTokenClaims(c, CLIENT_ID, now);
  const claims = (over: Record<string, unknown>) => goodClaims(over, now.getTime());
  it('acepta claims válidos y normaliza el email', () => {
    expect(ok(claims({}))).toEqual({ email: 'ana@example.com' });
    expect(ok(claims({ iss: 'accounts.google.com' }))).toEqual({ email: 'ana@example.com' });
    expect(ok(claims({ aud: ['otro', CLIENT_ID] }))).toEqual({ email: 'ana@example.com' });
  });
  it('rechaza email_verified distinto de true (false, string, ausente)', () => {
    for (const v of [false, 'true', 1, undefined]) expect(() => ok(claims({ email_verified: v }))).toThrow(AuthError);
  });
  it('rechaza iss, aud y exp inválidos', () => {
    expect(() => ok(claims({ iss: 'https://evil.example' }))).toThrow(AuthError);
    expect(() => ok(claims({ aud: 'otro-cliente' }))).toThrow(AuthError);
    expect(() => ok(claims({ exp: Math.floor(now.getTime() / 1000) - 1 }))).toThrow(AuthError);
    expect(() => ok(claims({ exp: undefined }))).toThrow(AuthError);
  });
  it('rechaza claims vacíos o sin email', () => {
    expect(() => ok(null)).toThrow(AuthError);
    expect(() => ok(claims({ email: undefined }))).toThrow(AuthError);
  });
});

describe('callback (completeLogin)', () => {
  it('en la allowlist: crea la sesión y guarda solo el hash', async () => {
    const r = await login();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.email).toBe('ana@example.com');
    const rows = await t.db.query<{ token_hash: string; email: string }>('SELECT token_hash, email FROM sessions');
    expect(rows).toEqual([{ token_hash: hashToken(r.token), email: 'ana@example.com' }]);
    expect(JSON.stringify(rows)).not.toContain(r.token);
    expect((await t.db.query<{ action: string }>('SELECT action FROM audit_log')).map((a) => a.action)).toEqual(['login']);
  });

  it('fuera de la allowlist: 403 y ninguna fila en sessions', async () => {
    const r = await login({ exchange: async () => goodClaims({ email: 'intrusa@example.com' }, now.getTime()) });
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(await sessionCount()).toBe(0);
  });

  it('email_verified=false: 403, igual que fuera de la lista, y sin sesión', async () => {
    const r = await login({ exchange: async () => goodClaims({ email_verified: false }, now.getTime()) });
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(await sessionCount()).toBe(0);
  });

  it('allowlist vacía: nadie entra', async () => {
    const r = await login({ env: { ...env, ADMIN_EMAILS: '' } });
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(await sessionCount()).toBe(0);
  });

  it('no revela si el email existe: misma respuesta para cuenta fuera de la lista y no verificada', async () => {
    const a = await login({ exchange: async () => goodClaims({ email: 'intrusa@example.com' }, now.getTime()) });
    const b = await login({ exchange: async () => goodClaims({ email_verified: false }, now.getTime()) });
    expect(a.ok === false && b.ok === false && a.status === b.status).toBe(true);
    const audits = JSON.stringify(await t.db.query('SELECT actor, detail FROM audit_log'));
    expect(audits).not.toContain('intrusa@example.com');
  });

  it('state distinto, cookie ausente o malformada: 400 sin intercambiar el código', async () => {
    const exchange = vi.fn(async () => goodClaims({}, now.getTime()));
    expect(await login({ exchange, query: { code: 'abc', state: 'otro-state-distinto' } })).toMatchObject({ ok: false, status: 400 });
    expect(await login({ exchange, oauthCookie: undefined })).toMatchObject({ ok: false, status: 400 });
    expect(await login({ exchange, oauthCookie: 'basura' })).toMatchObject({ ok: false, status: 400 });
    expect(await login({ exchange, query: { code: 'abc' } })).toMatchObject({ ok: false, status: 400 });
    expect(await login({ exchange, query: { error: 'access_denied', state } })).toMatchObject({ ok: false, status: 400 });
    expect(exchange).not.toHaveBeenCalled();
    expect(await sessionCount()).toBe(0);
  });

  it('el verificador PKCE de la cookie es el que se manda al intercambio', async () => {
    const exchange = vi.fn(async () => goodClaims({}, now.getTime()));
    await login({ exchange });
    expect(exchange).toHaveBeenCalledWith('abc', verifier);
  });

  it('falla del intercambio con Google: 403 genérico, sin sesión', async () => {
    const r = await login({ exchange: async () => { throw new Error('invalid_grant'); } });
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(await sessionCount()).toBe(0);
  });

  it('sin configuración de Google o base: 503', async () => {
    expect(await login({ env: { ...env, GOOGLE_CLIENT_ID: '' } })).toMatchObject({ ok: false, status: 503 });
    expect(await login({ env: { ...env, DATABASE_URL: undefined } })).toMatchObject({ ok: false, status: 503 });
  });

  it('rate limit del callback: 10 por minuto y por IP, y se reinicia en la ventana siguiente', async () => {
    for (let i = 0; i < 10; i++) expect(await login({ oauthCookie: undefined })).toMatchObject({ status: 400 });
    expect(await login()).toMatchObject({ ok: false, status: 429 });
    expect(await login({ ip: '203.0.113.8' })).toMatchObject({ ok: true });
    expect(await login({ now: new Date(now.getTime() + 61_000) })).toMatchObject({ ok: true });
  });

  it('RATE_LIMIT_SECRET: en producción falta => falla cerrado (503); en desarrollo hay valor por defecto', async () => {
    expect(await login({ env: { ...env, NODE_ENV: 'production' } })).toMatchObject({ ok: false, status: 503 });
    expect(await login({ env: { ...env, VERCEL_ENV: 'preview' } })).toMatchObject({ ok: false, status: 503 });
    expect(await login({ env: { ...env, NODE_ENV: 'production', RATE_LIMIT_SECRET: 'x'.repeat(32) } })).toMatchObject({ ok: true });
    expect(await login({ env })).toMatchObject({ ok: true });
  });

  it('sin NODE_ENV ni VERCEL_ENV pero con PROD y sin secreto: 503; sin DEV explícito tampoco hay secreto por defecto', async () => {
    const { DEV: _dev, ...noDev } = env;
    expect(await login({ env: { ...noDev, PROD: 'true' } })).toMatchObject({ ok: false, status: 503 });
    expect(await login({ env: { ...env, PROD: 'true' } })).toMatchObject({ ok: false, status: 503 });
    expect(await login({ env: noDev })).toMatchObject({ ok: false, status: 503 });
    expect(await login({ env: { ...noDev, PROD: 'true', RATE_LIMIT_SECRET: 'x'.repeat(32) } })).toMatchObject({ ok: true });
  });

  it('login_denied no se escribe más de 5 veces por minuto por IP (el 403 sigue igual)', async () => {
    const denied = () => login({ exchange: async () => goodClaims({ email: 'intrusa@example.com' }, now.getTime()), query: { code: 'abc', state } });
    // el rate limit del callback (10/min) corta antes que el de auditoría si se supera; 8 intentos < 10
    for (let i = 0; i < 8; i++) expect(await denied()).toMatchObject({ ok: false, status: 403 });
    const n = Number((await t.db.query<{ n: string }>("SELECT count(*) AS n FROM audit_log WHERE action = 'login_denied'"))[0]!.n);
    expect(n).toBe(5);
    // otra IP no se ve afectada
    await login({ ip: '198.51.100.9', exchange: async () => goodClaims({ email: 'intrusa@example.com' }, now.getTime()) });
    expect(Number((await t.db.query<{ n: string }>("SELECT count(*) AS n FROM audit_log WHERE action = 'login_denied'"))[0]!.n)).toBe(6);
  });

  it('el cookie de oauth se empaqueta y desempaqueta, y rechaza formas inválidas', () => {
    expect(unpackOauthCookie(cookie)).toEqual({ state, verifier });
    expect(unpackOauthCookie('a.b')).toBeNull();
    expect(unpackOauthCookie(undefined)).toBeNull();
  });
});
