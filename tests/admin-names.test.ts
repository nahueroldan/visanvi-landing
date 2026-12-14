// Saludo por nombre (tanda 2A): ADMIN_NAMES = `correo:Nombre,correo2:Nombre2`. Solo correos y nombres de ejemplo.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanName, nameFor, NAME_MAX, parseAdminNames } from '../src/lib/admin-names';
import { guard, type GuardContext } from '../src/lib/guard';
import { createSession } from '../src/lib/session';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import Home from '../src/pages/admin/index.astro';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });

describe('parseAdminNames', () => {
  it('lee pares correo:Nombre separados por coma, con correo en minúsculas y espacios sobrantes recortados', () => {
    const m = parseAdminNames(' Ana@Example.com : Ana , luz@example.com:Luz María ');
    expect([...m]).toEqual([['ana@example.com', 'Ana'], ['luz@example.com', 'Luz María']]);
    expect(nameFor('ANA@example.COM', 'ana@example.com:Ana')).toBe('Ana');
  });

  it('admite acentos, eñes, apóstrofe, punto y guion', () => {
    for (const n of ['María José', 'Ñandú', "D'Arcy", 'Ana-Paula', 'Dr. Pérez', 'Zoë']) expect(cleanName(n), n).toBe(n);
  });

  it('ignora lo inválido sin romper lo demás', () => {
    const raw = [
      'sin-dos-puntos', ':SinCorreo', 'ana@example.com:', 'noesuncorreo:Ana', 'a b@example.com:Ana',
      'x@example.com:<b>Ana</b>', 'y@example.com:Ana<script>', 'z@example.com:Ana 123', 'w@example.com:123',
      `v@example.com:${'a'.repeat(NAME_MAX + 1)}`, 'u@example.com:😀', 'bien@example.com:Bien',
    ].join(',');
    expect([...parseAdminNames(raw)]).toEqual([['bien@example.com', 'Bien']]);
  });

  it('el límite es de 40 letras (cuenta letras, no bytes)', () => {
    expect(cleanName('ñ'.repeat(NAME_MAX))).toBe('ñ'.repeat(NAME_MAX));
    expect(cleanName('ñ'.repeat(NAME_MAX + 1))).toBeNull();
  });

  it('el nombre con dos puntos o comas no cuela: lo que sobra se descarta como entrada aparte', () => {
    expect([...parseAdminNames('a@example.com:Ana:Lopez')]).toEqual([]);
    expect([...parseAdminNames('a@example.com:Ana,Lopez')]).toEqual([['a@example.com', 'Ana']]);
  });

  it('si un correo se repite vale el primero; vacío o ausente no da nombres', () => {
    expect(parseAdminNames('a@example.com:Ana,A@example.com:Otra').get('a@example.com')).toBe('Ana');
    for (const v of [undefined, '', '  ', ',,,']) expect(parseAdminNames(v).size).toBe(0);
    expect(nameFor('a@example.com', undefined)).toBeUndefined();
  });

  it('no hay prototipos: claves raras no devuelven nada', () => {
    expect(nameFor('__proto__', 'a@example.com:Ana')).toBeUndefined();
    expect(nameFor('constructor', 'a@example.com:Ana')).toBeUndefined();
  });
});

describe('el middleware completa locals.user.name', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  const ORIGIN = 'https://visanvi.example';
  async function run(env: Record<string, string>) {
    const s = await createSession(t.db, 'ana@example.com', now);
    const url = new URL(`${ORIGIN}/admin`);
    const ctx: GuardContext = { request: new Request(url), url, routePattern: '/admin', cookies: fakeJar({ '__Host-session': s.token }).jar, locals: {} };
    await guard(ctx, { db: t.db, env, now: () => now }, async () => new Response('ok'));
    return ctx.locals.user;
  }

  it('con nombre configurado lo pone; sin nombre (o inválido) no agrega el campo', async () => {
    expect((await run({ ADMIN_EMAILS: 'ana@example.com', ADMIN_NAMES: 'ana@example.com:Ana' }))?.name).toBe('Ana');
    expect(await run({ ADMIN_EMAILS: 'ana@example.com' })).not.toHaveProperty('name');
    expect(await run({ ADMIN_EMAILS: 'ana@example.com', ADMIN_NAMES: 'ana@example.com:<b>Ana</b>' })).not.toHaveProperty('name');
    expect(await run({ ADMIN_EMAILS: 'ana@example.com', ADMIN_NAMES: 'otra@example.com:Otra' })).not.toHaveProperty('name');
  });
});

describe('el saludo del inicio', () => {
  const render = async (locals: object) => {
    const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
    return c.renderToString(Home as never, { request: new Request('http://localhost:4321/admin'), locals } as never);
  };
  const user = { email: 'ana@example.com', tokenHash: 'h' };

  it('"Hola, <Nombre>" con nombre y "Hola" sin nombre; nunca muestra el correo', async () => {
    const withName = await render({ user: { ...user, name: 'María José' } });
    expect(withName).toContain('<h1>Hola, María José</h1>');
    expect(withName).not.toContain('ana@example.com');
    const without = await render({ user });
    expect(without).toContain('<h1>Hola</h1>');
    expect(without).not.toContain('ana@example.com');
  });

  it('aunque llegara un nombre con HTML (no pasa por el parseo), se escapa al mostrarlo', async () => {
    const html = await render({ user: { ...user, name: '<img src=x onerror=alert(1)>' } });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
  });
});
