// Las pantallas por texto (`/admin/textos/<seccion>/<campo>`) ya no existen: el editor en línea de la sección es el único camino
// para cambiar textos sueltos. La dirección vieja redirige con 301 a la sección (sin enlaces rotos) y el guardado de un solo
// texto (`key` + `accion`) se retiró: el endpoint solo acepta "guardar varios" (`modo=guardar-seccion`).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SECTIONS, TEXT_FIELDS } from '../src/lib/editable-texts';
import { guard, type GuardContext } from '../src/lib/guard';
import { createSession } from '../src/lib/session';
import { loadTexts } from '../src/lib/texts-repo';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import Field from '../src/pages/admin/textos/[seccion]/[campo].astro';
import { POST as saveEndpoint } from '../src/pages/api/admin/textos/index';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE site_texts, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false, last_publish_at = NULL`);
  vi.unstubAllEnvs();
});

const ORIGIN = 'https://visanvi.example';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };

async function page(seccion: string, campo: string, o: { locals?: object } = {}) {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const res = await c.renderToResponse(Field as never, {
    request: new Request(`${ORIGIN}/admin/textos/${seccion}/${campo}`),
    locals: o.locals ?? { user }, params: { seccion, campo },
  } as never);
  return { res, html: await res.text() };
}
async function post(form: Record<string, string> | null, locals: object = { user }) {
  const url = new URL(`${ORIGIN}/api/admin/textos`);
  const headers: Record<string, string> = { origin: ORIGIN };
  if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
  const jar = fakeJar();
  const res = await saveEndpoint({ request: new Request(url, { method: 'POST', headers, body: form ? new URLSearchParams(form).toString() : undefined }), url, params: {}, locals, cookies: jar.jar } as never);
  return { res, jar };
}

describe('las pantallas por texto redirigen a la sección', () => {
  it('cada dirección vieja /admin/textos/<sección>/<campo> responde 301 a /admin/textos/<sección>', async () => {
    const slug = (key: string) => key.replaceAll('.', '-').toLowerCase();
    for (const f of TEXT_FIELDS) {
      const { res } = await page(f.section, slug(f.key));
      expect(res.status, `${f.section}/${slug(f.key)}`).toBe(301);
      expect(res.headers.get('Location')).toBe(`/admin/textos/${f.section}`);
    }
    for (const s of SECTIONS) expect((await page(s.id, 'cualquier-cosa')).res.headers.get('Location')).toBe(`/admin/textos/${s.id}`);
  });

  it('la redirección no toca la base y solo conoce secciones de la lista blanca (el resto es un 404 amable)', async () => {
    h.db = null; // si tocara la base, fallaría distinto
    try {
      for (const s of ['PORTADA', '..', '%2f', '__proto__', 'nope', 'constructor']) {
        const { res, html } = await page(s, 'hero-title');
        expect(res.status, s).toBe(404);
        expect(html).toContain('No encontramos esa parte');
        expect(html).toContain('Volver a Cambiar un texto');
      }
    } finally { h.db = t.db; }
  });

  it('sin sesión redirige al login', async () => {
    const { res } = await page('portada', 'hero-title', { locals: {} });
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/api/auth/login');
  });

  it('el guard rechaza con 400 los rastros de evasión bajo /admin/textos y deja pasar la dirección buena', async () => {
    const now = new Date('2026-12-13T12:00:00Z');
    const s = await createSession(t.db, A, now);
    const run = async (p: string) => {
      const url = new URL(ORIGIN + p);
      const ctx: GuardContext = { request: new Request(url), url, routePattern: '/admin/textos/[seccion]/[campo]', cookies: fakeJar({ '__Host-session': s.token }).jar, locals: {} };
      const next = vi.fn(async () => new Response('ok'));
      return { res: await guard(ctx, { db: t.db, env: { ADMIN_EMAILS: A }, now: () => now }, next), next };
    };
    for (const p of ['/admin/textos/portada/hero%2ftitle', '/admin/textos/portada%2fhero-title', '/admin/textos/portada/hero-title%25', '/admin/textos/portada/hero-title%5c']) {
      const r = await run(p);
      expect([p, r.res.status]).toEqual([p, 400]);
      expect(r.next).not.toHaveBeenCalled();
    }
    expect((await run('/admin/textos/portada/hero-title')).next).toHaveBeenCalledOnce();
  });
});

describe('el guardado de un solo texto se retiró', () => {
  it('"key" + "accion" ya no guardan nada: 400 y la base queda igual', async () => {
    for (const accion of ['guardar', 'siguiente', 'original', 'descartar']) {
      const r = await post({ key: 'hero.subtitle', accion, value: 'Un subtítulo nuevo' });
      expect([accion, r.res.status]).toEqual([accion, 400]);
    }
    expect((await loadTexts(t.db)).size).toBe(0);
  });

  it('sin usuario: 401; sin formulario: 400', async () => {
    expect((await post({ modo: 'guardar-seccion' }, {})).res.status).toBe(401);
    expect((await post(null)).res.status).toBe(400);
  });
});
