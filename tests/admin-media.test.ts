import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeJar } from './helpers/http';
import { blobUrl, exeBytes, fakeStore, mp4Bytes, STORE_HOST, TOKEN, webpBytes } from './helpers/media';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown, store: null as unknown, handleUpload: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));
vi.mock('../src/lib/blob-store', async (orig) => ({ ...(await orig<typeof import('../src/lib/blob-store')>()), createBlobStore: () => h.store }));
// handleUpload falso: ejecuta onBeforeGenerateToken como el SDK real y devuelve un token de mentira
vi.mock('@vercel/blob/client', () => ({
  handleUpload: vi.fn(async (o: { body: { payload: { pathname: string; clientPayload: string | null; multipart: boolean } }; onBeforeGenerateToken: (p: string, c: string | null, m: boolean) => Promise<unknown> }) => {
    const opts = await o.onBeforeGenerateToken(o.body.payload.pathname, o.body.payload.clientPayload, o.body.payload.multipart);
    return { type: 'blob.generate-client-token', clientToken: 'tok', opts };
  }),
}));

import { POST as blobUpload } from '../src/pages/api/admin/blob-upload';
import { POST as create } from '../src/pages/api/admin/media/index';
import { POST as edit } from '../src/pages/api/admin/media/[id]/editar';
import { POST as setStatus } from '../src/pages/api/admin/media/[id]/estado';
import { POST as remove } from '../src/pages/api/admin/media/[id]/borrar';
import { POST as restore } from '../src/pages/api/admin/media/[id]/restaurar';
import EditPage from '../src/pages/admin/galeria/[id].astro';
import IndexPage from '../src/pages/admin/galeria/index.astro';
import NewPage from '../src/pages/admin/galeria/nueva.astro';

let t: Awaited<ReturnType<typeof createTestDb>>;
let fs: ReturnType<typeof fakeStore>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE media, audit_log, rate_limits, form_tokens; UPDATE site_state SET dirty = false`);
  fs = fakeStore({
    'media/img/a1.webp': { contentType: 'image/webp', bytes: webpBytes(1600, 1000) },
    'media/thumb/a1.webp': { contentType: 'image/webp', bytes: webpBytes(480, 300) },
    'media/video/v1.mp4': { contentType: 'video/mp4', bytes: mp4Bytes() },
    'media/poster/v1.webp': { contentType: 'image/webp', bytes: webpBytes(1280, 720) },
  });
  h.store = fs.store;
  vi.unstubAllEnvs();
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', TOKEN);
});

const ORIGIN = 'https://visanvi.example';
const user = { email: 'ana@example.com', tokenHash: 'h' };
const token = () => randomBytes(16).toString('base64url');
const imageForm = (o: Record<string, string> = {}) => new URLSearchParams({
  form_token: token(), type: 'image', src: blobUrl('media/img/a1.webp'), thumb_src: blobUrl('media/thumb/a1.webp'), poster: '', width: '1600', height: '1000',
  caption: 'Maceta', alt_es: 'Maceta terracota con flores', category: 'macetas', sort_order: '1', status: 'draft', ...o,
});
const videoForm = (o: Record<string, string> = {}) => imageForm({ type: 'video', src: blobUrl('media/video/v1.mp4'), thumb_src: '', poster: blobUrl('media/poster/v1.webp'), width: '1280', height: '720', ...o });

async function call(handler: (c: never) => Response | Promise<Response>, path: string, o: { params?: Record<string, string>; form?: URLSearchParams | null; user?: typeof user | null; accept?: string } = {}) {
  const url = new URL(ORIGIN + path);
  const headers: Record<string, string> = { origin: ORIGIN, accept: o.accept ?? 'text/html' };
  if (o.form !== null) headers['content-type'] = 'application/x-www-form-urlencoded';
  const request = new Request(url, { method: 'POST', headers, body: o.form === null ? undefined : (o.form ?? imageForm()).toString() });
  const jar = fakeJar();
  const res = await handler({ request, url, params: o.params ?? {}, locals: o.user === null ? {} : { user }, cookies: jar.jar } as never);
  return { res, jar };
}
const rows = () => t.db.query<{ id: string; status: string; type: string; width: number }>('SELECT id, status, type, width FROM media ORDER BY id');
const dirty = async () => (await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty;

describe('POST /api/admin/media (registro)', () => {
  it('foto válida: la guarda como borrador, audita, marca dirty y redirige', async () => {
    const { res } = await call(create, '/api/admin/media');
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/galeria?ok=creado_borrador');
    expect(await rows()).toMatchObject([{ type: 'image', status: 'draft', width: 1600 }]);
    expect((await t.db.query('SELECT action FROM audit_log')).map((r) => r.action)).toEqual(['media_create']);
    expect(await dirty()).toBe(true);
    expect(fs.calls.del).toEqual([]);
  });

  it('video con portada válido; publicado redirige con el aviso de publicar', async () => {
    const { res } = await call(create, '/api/admin/media', { form: videoForm({ status: 'published' }) });
    expect(res.headers.get('Location')).toBe('/admin/galeria?ok=creado_publicado');
    expect((await rows())[0]).toMatchObject({ type: 'video', status: 'published' });
  });

  it('las dimensiones reales del WebP mandan sobre las que declara el navegador', async () => {
    await call(create, '/api/admin/media', { form: imageForm({ width: '10', height: '10' }) });
    expect((await rows())[0]!.width).toBe(1600);
  });

  it('alt faltante o corto: 422 en JSON, y con navegador vuelve al formulario con las URLs ya subidas; los blobs NO se borran', async () => {
    for (const alt of ['', 'abc', '   ']) {
      const r = await call(create, '/api/admin/media', { form: imageForm({ alt_es: alt }), accept: 'application/json' });
      expect(r.res.status).toBe(422);
      expect((await r.res.json()).errors.alt_es).toContain('al menos 5');
    }
    const b = await call(create, '/api/admin/media', { form: imageForm({ alt_es: '' }), accept: 'text/html' });
    expect(b.res.status).toBe(303);
    expect(b.res.headers.get('Location')).toBe('/admin/galeria/nueva');
    expect(b.jar.sets[0]).toMatchObject({ name: '__Host-flash' });
    const flash = JSON.parse(Buffer.from(b.jar.sets[0]!.value, 'base64url').toString());
    expect(flash.values.src).toBe(blobUrl('media/img/a1.webp'));
    expect(await rows()).toEqual([]);
    expect(fs.calls.del).toEqual([]);
  });

  it('URL de otro host: 422, no se consulta head y no se borra nada ajeno', async () => {
    const r = await call(create, '/api/admin/media', { form: imageForm({ src: 'https://evil.example/media/img/a1.webp' }), accept: 'application/json' });
    expect(r.res.status).toBe(422);
    expect(await rows()).toEqual([]);
    expect(fs.calls.head).toEqual([]);
    // Un fallo de URL no prueba que el otro archivo sea inválido: no se borra nada (la purga de huérfanos lo recogerá)
    expect(fs.calls.del).toEqual([]);
  });

  it('un .exe renombrado a .webp se rechaza (422) y se borra el blob', async () => {
    fs.add('media/img/malo.webp', { contentType: 'image/webp', bytes: exeBytes() });
    const r = await call(create, '/api/admin/media', { form: imageForm({ src: blobUrl('media/img/malo.webp') }), accept: 'application/json' });
    expect(r.res.status).toBe(422);
    expect(await rows()).toEqual([]);
    expect(fs.calls.del).toContain(blobUrl('media/img/malo.webp'));
    expect(fs.map.has(blobUrl('media/img/malo.webp'))).toBe(false);
  });

  it('un mp4 con extensión .jpg se rechaza y se borra', async () => {
    fs.add('media/img/falso.jpg', { contentType: 'image/jpeg', bytes: mp4Bytes() });
    const r = await call(create, '/api/admin/media', { form: imageForm({ src: blobUrl('media/img/falso.jpg') }), accept: 'application/json' });
    expect(r.res.status).toBe(422);
    expect(fs.calls.del).toContain(blobUrl('media/img/falso.jpg'));
  });

  it('un registro rechazado NO borra blobs que ya usa otra fila', async () => {
    await call(create, '/api/admin/media');
    // Segundo registro: mismo src (en uso) con una miniatura falsificada
    fs.add('media/thumb/mala.webp', { contentType: 'image/webp', bytes: exeBytes() });
    const r = await call(create, '/api/admin/media', { form: imageForm({ thumb_src: blobUrl('media/thumb/mala.webp') }), accept: 'application/json' });
    expect(r.res.status).toBe(422);
    expect(fs.map.has(blobUrl('media/img/a1.webp'))).toBe(true);
    expect(fs.map.has(blobUrl('media/thumb/a1.webp'))).toBe(true);
    expect(fs.calls.del).toEqual([blobUrl('media/thumb/mala.webp')]);
  });

  it('registrar dos veces los mismos archivos con tokens distintos: 409/en_uso, sin duplicar ni borrar', async () => {
    await call(create, '/api/admin/media');
    const r = await call(create, '/api/admin/media', { accept: 'application/json' });
    expect(r.res.status).toBe(409);
    const b = await call(create, '/api/admin/media');
    expect(b.res.headers.get('Location')).toBe('/admin/galeria?ok=en_uso');
    expect((await rows()).length).toBe(1);
    expect(fs.calls.del).toEqual([]);
  });

  it('doble envío con el mismo token: una sola fila y aviso de duplicado', async () => {
    const form = imageForm();
    const a = await call(create, '/api/admin/media', { form });
    const b = await call(create, '/api/admin/media', { form });
    expect(a.res.headers.get('Location')).toBe('/admin/galeria?ok=creado_borrador');
    expect(b.res.headers.get('Location')).toBe('/admin/galeria?ok=duplicado');
    expect((await rows()).length).toBe(1);
    expect(fs.calls.del).toEqual([]);
  });

  it('video sin portada y foto sin miniatura: 422', async () => {
    expect((await call(create, '/api/admin/media', { form: videoForm({ poster: '' }), accept: 'application/json' })).res.status).toBe(422);
    expect((await call(create, '/api/admin/media', { form: imageForm({ thumb_src: '' }), accept: 'application/json' })).res.status).toBe(422);
  });

  it('guarda las URLs canónicas verificadas y nunca el texto del formulario', async () => {
    await call(create, '/api/admin/media');
    const [r] = await t.db.query<{ src: string; thumb_src: string }>('SELECT src, thumb_src FROM media');
    expect(r).toEqual({ src: blobUrl('media/img/a1.webp'), thumb_src: blobUrl('media/thumb/a1.webp') });
  });

  it('un alias (mayúsculas, :443, /./) de un blob YA USADO da 409 y no borra ni duplica nada', async () => {
    await call(create, '/api/admin/media');
    const aliases = [
      'https://TESTSTORE123.public.blob.vercel-storage.com/media/img/a1.webp',
      `https://${STORE_HOST}:443/media/img/a1.webp`,
      `https://${STORE_HOST}/media/./img/a1.webp`,
      `https://${STORE_HOST}/media/.//img/a1.webp`.replace('.//', './'),
    ];
    for (const src of aliases) {
      const j = await call(create, '/api/admin/media', { form: imageForm({ src }), accept: 'application/json' });
      expect([src, j.res.status]).toEqual([src, 409]);
      const h = await call(create, '/api/admin/media', { form: imageForm({ src }), accept: 'text/html' });
      expect([src, h.res.status]).toEqual([src, 409]);
      expect(await h.res.text()).toContain('Volver a Fotos y videos');
    }
    expect(fs.calls.del).toEqual([]);
    expect(fs.has('media/img/a1.webp')).toBe(true);
    expect(fs.has('media/thumb/a1.webp')).toBe(true);
    expect((await rows()).length).toBe(1);
  });

  it('un fallo transitorio al leer los bytes NO borra el blob y conserva las URLs en el formulario', async () => {
    fs.store.readStart = async () => null;
    const b = await call(create, '/api/admin/media', { accept: 'text/html' });
    expect(b.res.status).toBe(303);
    expect(fs.calls.del).toEqual([]);
    expect(fs.has('media/img/a1.webp')).toBe(true);
    const flash = JSON.parse(Buffer.from(b.jar.sets[0]!.value, 'base64url').toString());
    expect(flash.values.src).toBe(blobUrl('media/img/a1.webp'));
    expect(flash.errors.file).toContain('en este momento');
    const j = await call(create, '/api/admin/media', { accept: 'application/json' });
    expect(j.res.status).toBe(422);
    expect(await rows()).toEqual([]);
  });

  it('sin sesión 401, sin token de formulario 400, sin store 503', async () => {
    expect((await call(create, '/api/admin/media', { user: null })).res.status).toBe(401);
    expect((await call(create, '/api/admin/media', { form: new URLSearchParams({ ...Object.fromEntries(imageForm()), form_token: 'x' }) })).res.status).toBe(400);
    expect((await call(create, '/api/admin/media', { form: null })).res.status).toBe(400);
    h.store = null;
    const r = await call(create, '/api/admin/media', { accept: 'application/json' });
    expect(r.res.status).toBe(503);
    expect(await r.res.json()).toEqual({ error: 'upload_not_configured' });
    // Desde un formulario HTML: página amigable, no JSON crudo
    const page = await call(create, '/api/admin/media', { accept: 'text/html' });
    expect(page.res.status).toBe(503);
    expect(page.res.headers.get('Content-Type')).toContain('text/html');
    const html = await page.res.text();
    expect(html).toContain('Todavía no se pueden subir fotos');
    expect(html).toContain('Avisale a quien te armó la página');
    expect(html).toContain('Volver a Fotos y videos');
    expect(await rows()).toEqual([]);
  });
});

describe('endpoints por id', () => {
  const editForm = (o: Record<string, string> = {}) => new URLSearchParams({ caption: 'Nuevo', alt_es: 'Descripción nueva válida', category: 'kokedamas', sort_order: '4', status: 'published', ...o });
  it('editar, estado, borrar y restaurar', async () => {
    await call(create, '/api/admin/media');
    const id = (await rows())[0]!.id;
    let r = await call(edit, `/api/admin/media/${id}/editar`, { params: { id }, form: editForm() });
    expect(r.res.headers.get('Location')).toBe('/admin/galeria?ok=guardado');
    r = await call(setStatus, `/api/admin/media/${id}/estado`, { params: { id }, form: new URLSearchParams({ status: 'draft' }) });
    expect(r.res.headers.get('Location')).toBe('/admin/galeria?ok=estado');
    expect((await call(setStatus, `/x`, { params: { id }, form: new URLSearchParams({ status: 'deleted' }) })).res.status).toBe(400);
    r = await call(remove, `/api/admin/media/${id}/borrar`, { params: { id }, form: null });
    expect(r.res.headers.get('Location')).toBe('/admin/galeria?ok=borrado');
    expect((await rows())[0]!.status).toBe('deleted');
    // Borrar no toca los blobs (los borra la purga a los 30 días)
    expect(fs.calls.del).toEqual([]);
    r = await call(edit, `/x`, { params: { id }, form: editForm() });
    expect(r.res.headers.get('Location')).toBe('/admin/galeria?ok=noexiste');
    r = await call(restore, `/x`, { params: { id }, form: null });
    expect(r.res.headers.get('Location')).toBe('/admin/galeria?ok=restaurado');
    expect((await rows())[0]!.status).toBe('draft');
  });

  it('editar con alt corto vuelve al formulario con el error', async () => {
    await call(create, '/api/admin/media');
    const id = (await rows())[0]!.id;
    const r = await call(edit, `/x`, { params: { id }, form: editForm({ alt_es: 'ab' }) });
    expect(r.res.headers.get('Location')).toBe(`/admin/galeria/${id}`);
    expect(r.jar.sets[0]!.name).toBe('__Host-flash');
  });

  it('ids inválidos: 404 sin tocar la base', async () => {
    for (const handler of [edit, setStatus, remove, restore]) {
      for (const id of ['a/b', '..', 'A', 'a%2fb', 'a%252f', '', 'x'.repeat(81), "a'; DROP TABLE media;--"]) {
        const { res } = await call(handler as never, '/api/admin/media/x', { params: { id } });
        expect([id, res.status]).toEqual([id, 404]);
      }
    }
    expect(await t.db.query('SELECT 1 FROM audit_log')).toEqual([]);
  });

  it('sin usuario: 401', async () => {
    expect((await call(remove, '/x', { params: { id: 'x' }, user: null })).res.status).toBe(401);
  });
});

describe('POST /api/admin/blob-upload', () => {
  const body = (o: Record<string, unknown> = {}) => ({ type: 'blob.generate-client-token', payload: { pathname: 'media/img/abc.webp', clientPayload: JSON.stringify({ contentType: 'image/webp', size: 1000 }), multipart: false, ...o } });
  async function up(b: unknown, o: { user?: typeof user | null; len?: number } = {}) {
    const text = typeof b === 'string' ? b : JSON.stringify(b);
    const request = new Request(`${ORIGIN}/api/admin/blob-upload`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', ...(o.len ? { 'content-length': String(o.len) } : {}) }, body: text });
    return blobUpload({ request, locals: o.user === null ? {} : { user } } as never);
  }

  it('con sesión fija tipo, tamaño, sufijo aleatorio y sin sobrescribir', async () => {
    const res = await up(body());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ type: 'blob.generate-client-token', clientToken: 'tok', opts: { allowedContentTypes: ['image/webp'], maximumSizeInBytes: 3 * 1024 * 1024, addRandomSuffix: true, allowOverwrite: false } });
    const v = await (await up(body({ pathname: 'media/video/v.mp4', clientPayload: JSON.stringify({ contentType: 'video/mp4', size: 5 }) }))).json();
    expect(v.opts).toMatchObject({ allowedContentTypes: ['video/mp4'], maximumSizeInBytes: 30 * 1024 * 1024 });
  });

  it('sin sesión: 401 y no genera token', async () => {
    const res = await up(body(), { user: null });
    expect(res.status).toBe(401);
    const { handleUpload } = await import('@vercel/blob/client');
    expect(vi.mocked(handleUpload)).not.toHaveBeenCalledTimes(99);
  });

  it('tipo o tamaño fuera de las reglas: denegado', async () => {
    const pay = (contentType: string, size: number) => JSON.stringify({ contentType, size });
    expect((await up(body({ clientPayload: pay('video/mp4', 10) }))).status).toBe(422); // mp4 en ruta .webp
    expect((await up(body({ clientPayload: pay('image/png', 10) }))).status).toBe(422);
    expect((await up(body({ clientPayload: pay('image/webp', 3 * 1024 * 1024 + 1) }))).status).toBe(422);
    expect((await up(body({ pathname: 'media/video/v.mp4', clientPayload: pay('video/mp4', 30 * 1024 * 1024 + 1) }))).status).toBe(422);
    expect((await up(body({ pathname: 'media/thumb/t.webp', clientPayload: pay('image/webp', 400 * 1024 + 1) }))).status).toBe(422);
    expect((await up(body({ clientPayload: null }))).status).toBe(400);
    expect((await up(body({ clientPayload: 'no-json' }))).status).toBe(400);
  });

  it('rutas inválidas: 400', async () => {
    for (const pathname of ['../media/img/a.webp', 'media/img/../a.webp', 'otra/img/a.webp', 'media/img/a.exe', 'media/img/a%2fb.webp', '/media/img/a.webp', 'media/img/a.png']) {
      expect([pathname, (await up(body({ pathname }))).status]).toEqual([pathname, 400]);
    }
  });

  it('cuerpo inválido, evento distinto (upload-completed) o demasiado grande: 400', async () => {
    expect((await up('no json')).status).toBe(400);
    expect((await up({ type: 'blob.upload-completed', payload: { blob: {} } })).status).toBe(400);
    expect((await up(null)).status).toBe(400);
    expect((await up(body(), { len: 100000 })).status).toBe(400);
  });

  it('rate limit: 30 por hora y por usuaria; la 31 recibe 429 con Retry-After', async () => {
    for (let i = 0; i < 30; i++) expect((await up(body())).status).toBe(200);
    const res = await up(body());
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    // Otra usuaria tiene su propio contador
    const other = await blobUpload({ request: new Request(`${ORIGIN}/api/admin/blob-upload`, { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify(body()) }), locals: { user: { email: 'otra@example.com', tokenHash: 'z' } } } as never);
    expect(other.status).toBe(200);
  });

  it('un pedido rechazado por reglas no consume cuota', async () => {
    for (let i = 0; i < 40; i++) await up(body({ pathname: '../x' }));
    expect((await up(body())).status).toBe(200);
  });

  it('sin BLOB_READ_WRITE_TOKEN: 503 upload_not_configured', async () => {
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', '');
    const res = await up(body());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'upload_not_configured' });
  });
});

describe('páginas de la galería', () => {
  const render = async (page: unknown, path: string, o: { user?: boolean; params?: Record<string, string>; cookie?: string } = {}) => {
    const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
    const res = await c.renderToResponse(page as never, { request: new Request(ORIGIN + path, o.cookie ? { headers: { cookie: o.cookie } } : undefined), params: o.params, locals: o.user === false ? {} : { user } } as never);
    return { res, html: await res.text() };
  };

  it('lista: miniatura con su alt, estados, papelera y la marca de cambios sin publicar en la barra de arriba', async () => {
    await call(create, '/api/admin/media', { form: imageForm({ alt_es: 'Maceta "x" onerror=alert(1) con flores' }) });
    const { res, html } = await render(IndexPage, '/admin/galeria');
    expect(res.status).toBe(200);
    expect(html).not.toContain('Hiciste cambios que todavía no se ven');
    expect(html).toContain('aria-label="Publicar: hay cambios sin publicar"');
    expect(html).toContain(blobUrl('media/thumb/a1.webp'));
    expect(html).toContain('alt="Maceta &quot;x&quot; onerror=alert(1) con flores"');
    expect(html).not.toMatch(/<img[^>]*" onerror=/);
    expect(html).toContain('Subir una foto o video');
    expect(html).toContain('href="/admin/galeria/nueva?desde=galeria"');
  });

  it('sin BLOB_READ_WRITE_TOKEN avisa que todavía no se puede subir, sin nombrar la configuración, y no rompe', async () => {
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', '');
    const list = await render(IndexPage, '/admin/galeria');
    expect(list.res.status).toBe(200);
    expect(list.html).toContain('Todavía no se pueden subir fotos');
    expect(list.html).not.toContain('BLOB_READ_WRITE_TOKEN');
    expect(list.html).not.toContain('Subir una foto o video</a>');
    const n = await render(NewPage, '/admin/galeria/nueva');
    expect(n.html).toContain('Todavía no se pueden subir fotos');
    expect(n.html).not.toContain('data-media-form');
  });

  it('nueva: formulario con accept, token, aviso de JavaScript y alt obligatorio', async () => {
    const { html } = await render(NewPage, '/admin/galeria/nueva');
    // dos botones grandes: la cámara (capture) y la galería (sin capture, con videos)
    expect(html).toMatch(/<input type="file"[^>]*id="f-file-camera"[^>]*accept="image\/\*" capture="environment"/);
    expect(html).toMatch(/<input type="file"[^>]*id="f-file-gallery"[^>]*accept="image\/\*,video\/mp4,video\/webm"/);
    expect(html.match(/capture=/g)).toHaveLength(1);
    expect(html).toContain('>Sacar una foto ahora</label>');
    expect(html).toContain('>Elegir de mi galería</label>');
    expect(html).toContain('<noscript>');
    expect(html).toMatch(/name="form_token" value="[A-Za-z0-9_-]{22,}"/);
    expect(html).toMatch(/<textarea[^>]*id="f-alt_es"[^>]*required/);
    expect(html).toContain('minlength="5"');
  });

  it('los formularios de subir y de cambiar no traen textos de ayuda, pero sí etiquetas, contador y validaciones', async () => {
    const HELP = ['Sacá una foto ahora o elegí una de tu galería', 'Las fotos se achican solas', 'Es para que lo lean personas que no ven bien', 'Mientras más chico el número', 'Lo que elegís', 'Son tres pasos', 'Paso 1', 'Paso 2', 'Paso 3', 'Para poner otra foto o video', 'No pasa nada, no se perdió'];
    const text = (html: string) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    // subir: en blanco y con un error de validación (alt corto), que vuelve con la cookie de un solo uso
    const blank = (await render(NewPage, '/admin/galeria/nueva')).html;
    const bad = await call(create, '/api/admin/media', { form: imageForm({ alt_es: 'abc' }), accept: 'text/html' });
    const withError = (await render(NewPage, '/admin/galeria/nueva', { cookie: `__Host-flash=${bad.jar.sets[0]!.value}` })).html;
    expect(withError).toMatch(/Revisá (este dato|estos datos)/);
    expect(withError).toContain('id="e-alt_es"');
    expect(withError).toContain('aria-invalid="true"');
    expect(withError).toMatch(/<textarea[^>]*aria-describedby="c-alt_es e-alt_es"/);
    // cambiar una foto
    await call(create, '/api/admin/media');
    const id = (await rows())[0]!.id;
    const edit = (await render(EditPage, `/admin/galeria/${id}`, { params: { id } })).html;
    for (const [what, html] of [['subir', blank], ['subir con error', withError], ['cambiar', edit]] as const) {
      for (const w of HELP) expect(text(html), `${what}: ${w}`).not.toContain(w);
      expect(html, what).not.toMatch(/class="adm-hint"[^>]*id="h-/);
      expect(html, what).toContain('<label for="f-alt_es">Contá qué se ve en la foto</label>');
      expect(html, what).toContain('id="c-alt_es"'); // contador de letras
      expect(html, what).toMatch(/placeholder="Ej\.: /); // el ejemplo corto reemplaza al texto de ayuda
    }
    expect(blank).toContain('aria-label="Los 3 pasos"'); // el avance de la subida se mantiene
  });

  it('editar: muestra la foto y el formulario; id inexistente o inválido da 404 amigable', async () => {
    await call(create, '/api/admin/media');
    const id = (await rows())[0]!.id;
    const ok = await render(EditPage, `/admin/galeria/${id}`, { params: { id } });
    expect(ok.res.status).toBe(200);
    expect(ok.html).toContain(`action="/api/admin/media/${id}/editar"`);
    expect(ok.html).toContain('alt="Maceta terracota con flores"');
    for (const bad of ['no-existe', '..', 'A%2fb']) {
      const r = await render(EditPage, `/admin/galeria/x`, { params: { id: bad } });
      expect([bad, r.res.status]).toEqual([bad, 404]);
      expect(r.html).toContain('Volver a Fotos y videos');
    }
    await call(remove, '/x', { params: { id }, form: null });
    expect((await render(EditPage, `/admin/galeria/${id}`, { params: { id } })).res.status).toBe(404);
  });

  it('sin usuario redirige al login', async () => {
    for (const p of [IndexPage, NewPage]) expect((await render(p, '/admin/galeria', { user: false })).res.status).toBe(302);
  });
});
