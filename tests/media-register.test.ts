import { describe, expect, it } from 'vitest';
import { INVALID_FILE_CODES, ownedUrls, parseStoreUrl, verifyFile, verifyRegistration } from '../src/lib/media-register';
import { blobUrl, exeBytes, fakeStore, jpegBytes, mp4Bytes, pngBytes, STORE_HOST, webmBytes, webpBytes } from './helpers/media';

const OK_IMG = { contentType: 'image/webp', bytes: webpBytes(1600, 1000) };

describe('parseStoreUrl: la URL tiene que ser de NUESTRO store', () => {
  const good = blobUrl('media/img/abc123-XyZ.webp');
  it('acepta la URL del store (host sin importar mayúsculas)', () => {
    expect(parseStoreUrl(good, STORE_HOST, 'img')).toEqual({ href: good, pathname: 'media/img/abc123-XyZ.webp' });
    expect(parseStoreUrl(good.replace('teststore123', 'TestStore123'), STORE_HOST, 'img')?.href).toBe(good);
  });
  it('rechaza otros hosts, esquemas, credenciales, puertos, query, hash y trucos de host', () => {
    for (const bad of [
      'https://evil.example/media/img/a.webp',
      `https://evil.example/${STORE_HOST}/media/img/a.webp`,
      `https://${STORE_HOST}.evil.example/media/img/a.webp`,
      `https://evil-${STORE_HOST}/media/img/a.webp`,
      `https://${STORE_HOST}@evil.example/media/img/a.webp`,
      `https://evil.example@${STORE_HOST}/media/img/a.webp`,
      `https://user:pw@${STORE_HOST}/media/img/a.webp`,
      `https://${STORE_HOST}:8443/media/img/a.webp`,
      `http://${STORE_HOST}/media/img/a.webp`,
      `ftp://${STORE_HOST}/media/img/a.webp`,
      `//${STORE_HOST}/media/img/a.webp`,
      `https://${STORE_HOST}/media/img/a.webp?x=1`,
      `https://${STORE_HOST}/media/img/a.webp#x`,
      `https://${STORE_HOST}/media/img/a%2e%2e.webp`,
      `https://${STORE_HOST}/media/img/..%2fimg/a.webp`,
      `https://${STORE_HOST}/media/img/../../etc/passwd.webp`,
      `https://${STORE_HOST}/media/video/a.webp`,
      `https://${STORE_HOST}/otra-carpeta/a.webp`,
      `https://127.0.0.1/media/img/a.webp`,
      `https://localhost/media/img/a.webp`,
      `https://169.254.169.254/media/img/a.webp`,
      `https://[::1]/media/img/a.webp`,
      `${good} `, ` ${good}`, `${good}\n`, `https://${STORE_HOST}\\@evil.example/media/img/a.webp`,
      '', 'javascript:alert(1)', 'data:image/webp;base64,AAAA', 'x'.repeat(600),
    ]) {
      expect([bad, parseStoreUrl(bad, STORE_HOST, 'img')]).toEqual([bad, null]);
    }
    expect(parseStoreUrl(undefined, STORE_HOST, 'img')).toBeNull();
    expect(parseStoreUrl(null, STORE_HOST, 'img')).toBeNull();
    // La clase tiene que coincidir con el campo
    expect(parseStoreUrl(good, STORE_HOST, 'thumb')).toBeNull();
  });
});

describe('verifyFile', () => {
  it('un WebP real y consistente pasa y trae sus dimensiones reales', async () => {
    const f = fakeStore({ 'media/img/ok1.webp': OK_IMG });
    const r = await verifyFile(f.store, 'src', blobUrl('media/img/ok1.webp'), 'img');
    expect(r).toMatchObject({ ok: true, file: { field: 'src', mime: 'image/webp', width: 1600, height: 1000, size: OK_IMG.bytes.length } });
    expect(f.calls.head).toEqual([blobUrl('media/img/ok1.webp')]);
    expect(f.calls.readStart).toEqual([blobUrl('media/img/ok1.webp')]);
  });

  it('un JPEG real en media/thumb y un mp4 / webm reales pasan', async () => {
    const f = fakeStore({
      'media/thumb/t.jpg': { contentType: 'image/jpeg', bytes: jpegBytes() },
      'media/video/v.mp4': { contentType: 'video/mp4', bytes: mp4Bytes() },
      'media/video/w.webm': { contentType: 'video/webm', bytes: webmBytes() },
    });
    expect((await verifyFile(f.store, 'thumb_src', blobUrl('media/thumb/t.jpg'), 'thumb')).ok).toBe(true);
    expect((await verifyFile(f.store, 'src', blobUrl('media/video/v.mp4'), 'video')).ok).toBe(true);
    expect((await verifyFile(f.store, 'src', blobUrl('media/video/w.webm'), 'video')).ok).toBe(true);
  });

  it('un .exe renombrado a .webp se rechaza aunque diga ser image/webp', async () => {
    const f = fakeStore({ 'media/img/malo.webp': { contentType: 'image/webp', bytes: exeBytes() } });
    const r = await verifyFile(f.store, 'src', blobUrl('media/img/malo.webp'), 'img');
    expect(r).toMatchObject({ ok: false, error: { code: 'mismatch', field: 'src' } });
  });

  it('un mp4 con extensión .jpg (Content-Type image/jpeg) se rechaza por no coincidir', async () => {
    const f = fakeStore({ 'media/img/falso.jpg': { contentType: 'image/jpeg', bytes: mp4Bytes() } });
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/falso.jpg'), 'img')).toMatchObject({ ok: false, error: { code: 'mismatch' } });
  });

  it('un PNG real declarado como WebP, un WebP declarado como JPEG y un mp4 declarado como webm se rechazan', async () => {
    const f = fakeStore({
      'media/img/a.webp': { contentType: 'image/webp', bytes: pngBytes() },
      'media/img/b.jpg': { contentType: 'image/jpeg', bytes: webpBytes() },
      'media/video/c.webm': { contentType: 'video/webm', bytes: mp4Bytes() },
    });
    for (const [p, kind] of [['media/img/a.webp', 'img'], ['media/img/b.jpg', 'img'], ['media/video/c.webm', 'video']] as const) {
      expect([p, (await verifyFile(f.store, 'src', blobUrl(p), kind)).ok]).toEqual([p, false]);
    }
  });

  it('Content-Type no permitido (por ejemplo html o svg) se rechaza antes de leer bytes', async () => {
    const f = fakeStore({ 'media/img/x.webp': { contentType: 'text/html', bytes: webpBytes() }, 'media/img/y.webp': { contentType: 'image/svg+xml', bytes: webpBytes() } });
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/x.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'bad_type' } });
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/y.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'bad_type' } });
    expect(f.calls.readStart).toEqual([]);
  });

  it('tamaños: video de más de 30 MB, foto de más de 3 MB, miniatura de más de 400 KB y archivos vacíos', async () => {
    const f = fakeStore({
      'media/video/grande.mp4': { contentType: 'video/mp4', bytes: mp4Bytes(), size: 30 * 1024 * 1024 + 1 },
      'media/video/justo.mp4': { contentType: 'video/mp4', bytes: mp4Bytes(), size: 30 * 1024 * 1024 },
      'media/img/grande.webp': { ...OK_IMG, size: 3 * 1024 * 1024 + 1 },
      'media/thumb/grande.webp': { ...OK_IMG, size: 400 * 1024 + 1 },
      'media/img/vacio.webp': { ...OK_IMG, size: 0 },
    });
    const big = await verifyFile(f.store, 'src', blobUrl('media/video/grande.mp4'), 'video');
    expect(big).toMatchObject({ ok: false, error: { code: 'too_large' } });
    expect(!big.ok && big.error.message).toContain('El video pesa más de 30 MB');
    expect((await verifyFile(f.store, 'src', blobUrl('media/video/justo.mp4'), 'video')).ok).toBe(true);
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/grande.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'too_large' } });
    expect(await verifyFile(f.store, 'thumb_src', blobUrl('media/thumb/grande.webp'), 'thumb')).toMatchObject({ ok: false, error: { code: 'too_large' } });
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/vacio.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'too_large' } });
  });

  it('dimensiones enormes (bomba de descompresión) se rechazan aunque el archivo pese poco', async () => {
    const f = fakeStore({ 'media/img/enorme.webp': { contentType: 'image/webp', bytes: webpBytes(16000, 16000, 'VP8X') } });
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/enorme.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'too_big_dimensions' } });
  });

  it('URL de otro host: no se consulta ni head ni la URL', async () => {
    const f = fakeStore({ 'media/img/ok1.webp': OK_IMG });
    const r = await verifyFile(f.store, 'src', 'https://evil.example/media/img/ok1.webp', 'img');
    expect(r).toMatchObject({ ok: false, error: { code: 'foreign_url' } });
    expect(f.calls.head).toEqual([]);
    expect(f.calls.readStart).toEqual([]);
  });

  it('un blob que no existe, o del que no se pueden leer bytes, falla con mensaje claro', async () => {
    const f = fakeStore({ 'media/img/ok1.webp': OK_IMG });
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/no-esta.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'not_found' } });
    f.store.readStart = async () => null;
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/ok1.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'unreadable' } });
  });

  it('si head devolviera otra ruta u otro host, se rechaza', async () => {
    const f = fakeStore({ 'media/img/ok1.webp': OK_IMG });
    f.store.head = async () => ({ url: 'https://evil.example/media/img/ok1.webp', pathname: 'media/img/ok1.webp', size: 10, contentType: 'image/webp' });
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/ok1.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'foreign_url' } });
    f.store.head = async (url) => ({ url, pathname: 'media/img/otra.webp', size: 10, contentType: 'image/webp' });
    expect(await verifyFile(f.store, 'src', blobUrl('media/img/ok1.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'foreign_url' } });
  });
});

describe('verifyFile: forma canónica y tipo declarado', () => {
  const f = () => fakeStore({ 'media/img/ok1.webp': OK_IMG, 'media/img/b.jpg': { contentType: 'image/webp', bytes: webpBytes() } });
  it('un alias de la URL (mayúsculas, :443, /./, //) se rechaza como no canónico y ni se consulta head', async () => {
    const s = f();
    for (const alias of [
      `https://TESTSTORE123.public.blob.vercel-storage.com/media/img/ok1.webp`,
      `https://${STORE_HOST}:443/media/img/ok1.webp`,
      `https://${STORE_HOST}/media/./img/ok1.webp`,
      `https://${STORE_HOST}/media/img/./ok1.webp`,
      `https://${STORE_HOST}/./media/img/ok1.webp`,
    ]) {
      expect([alias, await verifyFile(s.store, 'src', alias, 'img')]).toEqual([alias, { ok: false, error: expect.objectContaining({ code: 'non_canonical' }) }]);
    }
    expect(s.calls.head).toEqual([]);
    expect((await verifyFile(s.store, 'src', blobUrl('media/img/ok1.webp'), 'img')).ok).toBe(true);
  });
  it('la extensión manda: un .jpg declarado como image/webp se rechaza aunque los bytes sean WebP', async () => {
    expect(await verifyFile(f().store, 'src', blobUrl('media/img/b.jpg'), 'img')).toMatchObject({ ok: false, error: { code: 'mismatch' } });
  });
  it('si leer los bytes falla (transitorio) el código es unreadable, distinto de mismatch', async () => {
    const s = f();
    s.store.readStart = async () => null;
    expect(await verifyFile(s.store, 'src', blobUrl('media/img/ok1.webp'), 'img')).toMatchObject({ ok: false, error: { code: 'unreadable' } });
    expect(INVALID_FILE_CODES).not.toContain('unreadable');
    expect(INVALID_FILE_CODES).not.toContain('not_found');
  });
});

describe('verifyRegistration y ownedUrls', () => {
  const files = {
    'media/img/ok1.webp': OK_IMG,
    'media/thumb/ok1.webp': { contentType: 'image/webp', bytes: webpBytes(480, 300) },
    'media/video/v1.mp4': { contentType: 'video/mp4', bytes: mp4Bytes() },
    'media/poster/v1.webp': { contentType: 'image/webp', bytes: webpBytes(1280, 720) },
  };
  it('foto: archivo + miniatura; video: archivo + portada', async () => {
    const f = fakeStore(files);
    const img = await verifyRegistration(f.store, { type: 'image', src: blobUrl('media/img/ok1.webp'), thumb_src: blobUrl('media/thumb/ok1.webp'), poster: null });
    expect(img).toMatchObject({ ok: true });
    expect(img.ok && img.files.map((x) => x.field)).toEqual(['src', 'thumb_src']);
    const vid = await verifyRegistration(f.store, { type: 'video', src: blobUrl('media/video/v1.mp4'), thumb_src: null, poster: blobUrl('media/poster/v1.webp') });
    expect(vid.ok && vid.files.map((x) => x.field)).toEqual(['src', 'poster']);
  });
  it('falla en el primer archivo malo y rechaza URLs repetidas', async () => {
    const f = fakeStore({ ...files, 'media/thumb/ok1.webp': { contentType: 'image/webp', bytes: exeBytes() } });
    expect(await verifyRegistration(f.store, { type: 'image', src: blobUrl('media/img/ok1.webp'), thumb_src: blobUrl('media/thumb/ok1.webp'), poster: null })).toMatchObject({ ok: false, error: { field: 'thumb_src', code: 'mismatch' } });
    // Un video con un src del tipo equivocado (clase img) no pasa
    expect(await verifyRegistration(f.store, { type: 'video', src: blobUrl('media/img/ok1.webp'), thumb_src: null, poster: blobUrl('media/poster/v1.webp') })).toMatchObject({ ok: false, error: { code: 'foreign_url' } });
    const same = blobUrl('media/img/ok1.webp');
    expect(await verifyRegistration(f.store, { type: 'image', src: same, thumb_src: same, poster: null })).toMatchObject({ ok: false, error: { code: 'duplicate_urls' } });
  });
  it('ownedUrls solo devuelve URLs del store con la forma esperada (lo único que se puede borrar)', () => {
    const f = fakeStore();
    const mine = blobUrl('media/img/ok1.webp');
    expect(ownedUrls(f.store, { type: 'image', src: mine, thumb_src: 'https://evil.example/media/thumb/x.webp', poster: null })).toEqual([mine]);
    expect(ownedUrls(f.store, { type: 'image', src: blobUrl('media/otra/x.webp'), thumb_src: null, poster: null })).toEqual([]);
    expect(ownedUrls(f.store, { type: 'image', src: mine, thumb_src: mine, poster: null })).toEqual([mine]);
  });
});
