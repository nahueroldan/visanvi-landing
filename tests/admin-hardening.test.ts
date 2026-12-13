import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { recordCronRun } from '../src/lib/cron-run';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import Confirm from '../src/pages/admin/sesiones/cerrar-todas.astro';
import Index from '../src/pages/admin/index.astro';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });

const user = { email: 'ana@example.com', tokenHash: 'h' };
const render = async (page: never, path: string, locals: object = { user }) => {
  const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
  const res = await c.renderToResponse(page, { request: new Request(`http://localhost:4321${path}`), locals });
  return { res, html: await res.text() };
};

describe('cerrar las sesiones de todas', () => {
  it('la página de confirmación es un formulario POST sin JavaScript, con la salida a "No"', async () => {
    const { res, html } = await render(Confirm as never, '/admin/sesiones/cerrar-todas');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(html).toMatch(/<form method="post" action="\/api\/admin\/sessions\/revoke-all-global"/);
    expect(html).toContain('Sí, cerrar todas las sesiones');
    expect(html).toContain('href="/admin"');
    expect(html).toContain('No, volver al panel');
    expect(html).toContain('todas las personas');
    expect(html.match(/<script/g)).toHaveLength(1); // solo /admin.js
  });

  it('sin usuario redirige al login', async () => {
    const { res } = await render(Confirm as never, '/admin/sesiones/cerrar-todas', {});
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/api/auth/login');
  });

  it('el panel distingue "mis sesiones" de "las de todas" y lleva al cierre global por la confirmación (no por un POST directo)', async () => {
    const { html } = await render(Index as never, '/admin');
    expect(html).toContain('Cerrar todas mis sesiones');
    expect(html).toContain('no afecta a las demás personas');
    expect(html).toMatch(/<a href="\/admin\/sesiones\/cerrar-todas"[^>]*>Cerrar las sesiones de todas<\/a>/);
    expect(html).not.toMatch(/<form[^>]*action="\/api\/admin\/sessions\/revoke-all-global"/);
  });
});

describe('/admin: limpieza automática', () => {
  it('sin corridas dice que todavía no corrió; con una, muestra fecha, borrados y errores', async () => {
    expect((await render(Index as never, '/admin')).html).toContain('Todavía no corrió');
    await recordCronRun(t.db, { purged: { events: 1, media: 0, orphan_blobs: 0, rate_limits: 0, sessions: 2, form_tokens: 0, audit_log: 0, blob_errors: 1 }, purge_ok: true, publish: 'hook_failed' });
    const { html } = await render(Index as never, '/admin');
    expect(html).toContain('Limpieza automática');
    expect(html).toContain('1 evento de la papelera');
    expect(html).toContain('2 sesiones vencidas');
    expect(html).toContain('falló el aviso de publicación');
    expect(html).toContain('role="alert"');
  });
});
