import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { recordCronRun } from '../src/lib/cron-run';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import Confirm from '../src/pages/admin/sesiones/cerrar-todas.astro';
import Ajustes from '../src/pages/admin/ajustes.astro';
import Gallery from '../src/pages/admin/galeria/index.astro';
import { readFileSync } from 'node:fs';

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
    expect(html).toContain('No, volver');
    expect(html.match(/href="\/admin\/ajustes"/g)).toHaveLength(2); // el "← Volver" de arriba y la salida del "No"
    expect(html).toContain('todas las personas');
    expect([...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1])).toEqual(['/admin.js', '/admin-help.js']); // solo los dos archivos externos del panel
  });

  it('sin usuario redirige al login', async () => {
    const { res } = await render(Confirm as never, '/admin/sesiones/cerrar-todas', {});
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/api/auth/login');
  });

  it('el panel distingue "mis sesiones" de "las de todas" y lleva al cierre global por la confirmación (no por un POST directo)', async () => {
    const { html } = await render(Ajustes as never, '/admin/ajustes');
    expect(html).toContain('Cerrar todas mis sesiones');
    expect(html).toContain('No afecta a las demás personas');
    expect(html).toMatch(/<a href="\/admin\/sesiones\/cerrar-todas"[^>]*>Cerrar las sesiones de todas<\/a>/);
    expect(html).not.toMatch(/<form[^>]*action="\/api\/admin\/sessions\/revoke-all-global"/);
  });
});

describe('/admin/ajustes: limpieza automática', () => {
  it('sin corridas dice que todavía no corrió; con una, muestra fecha, borrados y errores', async () => {
    expect((await render(Ajustes as never, '/admin/ajustes')).html).toContain('Todavía no corrió');
    await recordCronRun(t.db, { purged: { events: 1, media: 0, orphan_blobs: 0, rate_limits: 0, sessions: 2, form_tokens: 0, audit_log: 0, blob_errors: 1 }, purge_ok: true, publish: 'hook_failed' });
    const { html } = await render(Ajustes as never, '/admin/ajustes');
    expect(html).toContain('Limpieza automática');
    expect(html).toContain('1 taller o feria sacado de la página');
    expect(html).toContain('2 sesiones vencidas');
    expect(html).toContain('falló el aviso de publicación');
    expect(html).toContain('role="alert"');
  });
});

describe('accesibilidad del panel (render con el Container API y CSS fuente)', () => {
  it('las miniaturas de la galería llevan el alt real solo si hay título; sin título el texto ya está al lado (alt vacío, sin duplicar)', async () => {
    await t.pg.exec(`TRUNCATE media;
      INSERT INTO media (id, type, category, src, thumb_src, alt_es, caption, status) VALUES
      ('con-titulo','image','macetas','https://abc.public.blob.vercel-storage.com/media/img/a.webp','https://abc.public.blob.vercel-storage.com/media/thumb/a.webp','Maceta rosa con hojas pintadas','Maceta rosa','published'),
      ('sin-titulo','image','macetas','https://abc.public.blob.vercel-storage.com/media/img/b.webp','https://abc.public.blob.vercel-storage.com/media/thumb/b.webp','Kokedama colgado en una ventana',NULL,'published')`);
    const { html } = await render(Gallery as never, '/admin/galeria');
    const imgs = [...html.matchAll(/<img[^>]*>/g)].map((m) => m[0]);
    expect(imgs).toHaveLength(2);
    for (const i of imgs) expect(i).toMatch(/ alt(=|\s|>)/); // el atributo nunca falta
    expect(imgs.some((i) => i.includes('alt="Maceta rosa con hojas pintadas"'))).toBe(true);
    // Astro escribe el alt vacío como atributo sin valor (`alt`), equivalente a alt=""
    expect(imgs.some((i) => / alt( |>)/.test(i))).toBe(true);
    // Sin título (caption NULL) el <h3> muestra el alt_es: por eso la miniatura queda con alt vacío
    expect(html).toMatch(/<h3>Kokedama colgado en una ventana<\/h3>/);
    expect(html).toMatch(/<h3>Maceta rosa<\/h3>/);
  });

  it('CSS fuente: los links del resumen de errores y del menú declaran min-height de 56 px (objetivo táctil; el tamaño real se midió en un navegador)', () => {
    const css = readFileSync(new URL('../src/layouts/AdminLayout.astro', import.meta.url), 'utf8');
    expect(css).toMatch(/\.adm-summary a \{[^}]*min-height: 56px/);
    expect(css).toMatch(/\.adm-nav a \{[^}]*min-height: 56px/);
  });
});
