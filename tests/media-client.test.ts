import { describe, expect, it, vi } from 'vitest';
import {
  MOV_HELP_MESSAGE, MOV_MESSAGE, MOV_STEPS, overallPercent, trackTokenStatus, UPLOAD_RATE_LIMITED, UploadError, uploadErrorMessage, UPLOAD_FAILED,
  ACCEPT, buildPathname, checkVideoDuration, checkVideoSize, classifyFile, detectMime, fitWithin, JPEG_OUTPUT, pickOutput, planImage, uploadPayload, uploadPrepared,
  VIDEO_UNREADABLE, WEBP_OUTPUT, type PreparedMedia,
} from '../src/lib/media-client';
import { parseMediaPathname, parseUploadPayload } from '../src/lib/media-rules';

describe('fitWithin', () => {
  it('achica el lado largo a 1600 y conserva la proporción', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(3000, 4000, 480)).toEqual({ width: 360, height: 480 });
  });
  it('no agranda lo que ya es chico', () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(1600, 1600, 1600)).toEqual({ width: 1600, height: 1600 });
  });
  it('nunca devuelve menos de 1 px y rechaza tamaños inválidos', () => {
    expect(fitWithin(10000, 3, 480)).toEqual({ width: 480, height: 1 });
    for (const [w, h] of [[0, 10], [10, 0], [-1, 5], [NaN, 5]] as const) expect(() => fitWithin(w, h, 100)).toThrow(RangeError);
  });
  it('planImage: foto y miniatura a 1600 y 480', () => {
    expect(planImage(4032, 3024)).toEqual({ main: { width: 1600, height: 1200 }, thumb: { width: 480, height: 360 } });
  });
});

describe('decisión de tipo', () => {
  const f = (name: string, type: string, size = 1000) => ({ name, type, size });
  it('usa el type del archivo; si falta, la extensión', () => {
    expect(detectMime(f('a.jpg', 'image/jpg'))).toBe('image/jpeg');
    expect(detectMime(f('a.JPG', ''))).toBe('image/jpeg');
    expect(detectMime(f('a.webp', ''))).toBe('image/webp');
    expect(detectMime(f('a.mp4', ''))).toBe('video/mp4');
    expect(detectMime(f('sin-extension', ''))).toBe('');
    // El type manda sobre la extensión
    expect(detectMime(f('foto.jpg', 'video/mp4'))).toBe('video/mp4');
  });
  it('acepta jpg, png, webp, mp4 y webm', () => {
    for (const [t, kind] of [['image/jpeg', 'image'], ['image/png', 'image'], ['image/webp', 'image'], ['video/mp4', 'video'], ['video/webm', 'video']] as const) {
      expect(classifyFile(f('x', t))).toEqual({ ok: true, kind, mime: t });
    }
  });
  it('rechaza HEIC, mov, gif, svg, pdf y desconocidos con un mensaje claro', () => {
    expect(classifyFile(f('a.heic', 'image/heic'))).toMatchObject({ ok: false, message: expect.stringContaining('Más compatible') });
    expect(classifyFile(f('a.mov', 'video/quicktime'))).toEqual({ ok: false, message: MOV_MESSAGE });
    for (const t of ['image/gif', 'image/svg+xml', 'application/pdf', 'application/x-msdownload', '']) {
      expect([t, classifyFile(f('a', t)).ok]).toEqual([t, false]);
    }
  });
  it('accept del selector', () => {
    expect(ACCEPT).toBe('image/jpeg,image/png,image/webp,video/mp4,video/webm');
  });
});

describe('límites del video', () => {
  it('30 MB como máximo', () => {
    expect(checkVideoSize(30 * 1024 * 1024)).toBeNull();
    expect(checkVideoSize(30 * 1024 * 1024 + 1)).toContain('muy pesado');
  });
  it('45 segundos como máximo; duración ilegible = no se pudo leer', () => {
    expect(checkVideoDuration(45)).toBeNull();
    expect(checkVideoDuration(45.5)).toContain('dura más de 45 segundos');
    for (const d of [0, NaN, Infinity, -3]) expect(checkVideoDuration(d)).toBe(VIDEO_UNREADABLE);
    expect(VIDEO_UNREADABLE).toBe('No pudimos leer este video. Probá con otro.');
  });
});

describe('formato de salida', () => {
  it('WebP q0.82; si el navegador no devuelve image/webp, JPEG q0.85', () => {
    expect(pickOutput('image/webp')).toBe(WEBP_OUTPUT);
    expect(WEBP_OUTPUT).toEqual({ mime: 'image/webp', quality: 0.82, ext: 'webp' });
    for (const t of ['image/png', 'image/jpeg', '']) expect(pickOutput(t)).toBe(JPEG_OUTPUT);
    expect(JPEG_OUTPUT).toEqual({ mime: 'image/jpeg', quality: 0.85, ext: 'jpg' });
  });
});

describe('rutas y payload de subida', () => {
  it('buildPathname arma rutas que el servidor acepta y no usa el nombre original', () => {
    const rnd = new Uint8Array([1, 2, 3, 171, 205, 239, 0, 255, 16]);
    expect(buildPathname('img', 'image/webp', rnd)).toBe('media/img/010203abcdef00ff10.webp');
    for (const [kind, mime] of [['img', 'image/webp'], ['thumb', 'image/jpeg'], ['video', 'video/mp4'], ['video', 'video/webm'], ['poster', 'image/webp']] as const) {
      expect(parseMediaPathname(buildPathname(kind, mime))).toMatchObject({ kind, mime });
    }
    expect(() => buildPathname('img', 'image/gif')).toThrow();
  });
  it('el payload lo entiende el servidor', () => {
    expect(parseUploadPayload(uploadPayload({ type: 'video/mp4', size: 5 }))).toEqual({ contentType: 'video/mp4', size: 5 });
  });
});

describe('uploadPrepared', () => {
  const blob = (type: string, n: number) => new Blob([new Uint8Array(n)], { type });
  it('sube cada archivo con su ruta, tipo y payload, y devuelve las URLs por campo', async () => {
    const prepared: PreparedMedia = {
      type: 'image', width: 1600, height: 1200,
      files: { src: { blob: blob('image/webp', 100), mime: 'image/webp', kind: 'img' }, thumb_src: { blob: blob('image/webp', 10), mime: 'image/webp', kind: 'thumb' }, poster: undefined },
    };
    const upload = vi.fn(async (pathname: string, _body: Blob, _o: { contentType: string; clientPayload: string }) => ({ url: `https://s.example/${pathname}-xyz` }));
    const out = await uploadPrepared(prepared, upload, () => new Uint8Array(9));
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[0]![0]).toMatch(/^media\/img\/0{18}\.webp$/);
    expect(upload.mock.calls[1]![0]).toMatch(/^media\/thumb\//);
    expect(upload.mock.calls[0]![2]).toMatchObject({ contentType: 'image/webp', clientPayload: '{"contentType":"image/webp","size":100}' });
    expect(out.src).toContain('media/img/');
    expect(out.thumb_src).toContain('media/thumb/');
    expect(out.poster).toBe('');
  });
  it('un video sube el archivo y la portada, y corta en el primer error', async () => {
    const prepared: PreparedMedia = {
      type: 'video', width: 1280, height: 720,
      files: { src: { blob: blob('video/mp4', 500), mime: 'video/mp4', kind: 'video' }, thumb_src: undefined, poster: { blob: blob('image/webp', 20), mime: 'image/webp', kind: 'poster' } },
    };
    const ok = vi.fn(async (p: string, _b: Blob, _o: { contentType: string; clientPayload: string }) => ({ url: `https://s.example/${p}` }));
    const out = await uploadPrepared(prepared, ok);
    expect(out.src).toContain('media/video/');
    expect(out.poster).toContain('media/poster/');
    const failing = vi.fn(async (_p: string, _b: Blob, _o: { contentType: string; clientPayload: string }): Promise<{ url: string }> => { throw new Error('red caída'); });
    await expect(uploadPrepared(prepared, failing)).rejects.toThrow('red caída');
    expect(failing).toHaveBeenCalledTimes(1);
  });
});

describe('progreso, errores de subida y .mov', () => {
  const blob = (n: number) => new Blob([new Uint8Array(n)], { type: 'image/webp' });
  it('overallPercent pondera por bytes y se mantiene entre 0 y 100', () => {
    expect(overallPercent(200, 0, 0)).toBe(0);
    expect(overallPercent(200, 100, 50)).toBe(75);
    expect(overallPercent(200, 200, 0)).toBe(100);
    expect(overallPercent(200, 200, 500)).toBe(100);
    expect(overallPercent(0, 0, 0)).toBe(0);
  });
  it('uploadPrepared informa el progreso total y termina en 100', async () => {
    const prepared: PreparedMedia = { type: 'image', width: 10, height: 10, files: { src: { blob: blob(300), mime: 'image/webp', kind: 'img' }, thumb_src: { blob: blob(100), mime: 'image/webp', kind: 'thumb' }, poster: undefined } };
    const seen: number[] = [];
    const upload = vi.fn(async (p: string, b: Blob, o: { contentType: string; clientPayload: string; onProgress?: (l: number, t: number) => void }) => { o.onProgress?.(b.size / 2, b.size); return { url: `https://s.example/${p}` }; });
    await uploadPrepared(prepared, upload, undefined, (p) => seen.push(p));
    expect(seen[0]).toBe(0);
    expect(seen).toContain(38); // 150 de 400 bytes
    expect(seen.at(-1)).toBe(100);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });
  it('un 429 no es un error de red: mensaje propio; los demás estados tienen el suyo', () => {
    expect(uploadErrorMessage(429)).toBe(UPLOAD_RATE_LIMITED);
    expect(UPLOAD_RATE_LIMITED).toBe('Subiste muchos archivos esta hora: esperá un rato o probá con menos; cada foto cuenta doble.');
    expect(uploadErrorMessage(null)).toBe(UPLOAD_FAILED);
    expect(uploadErrorMessage(500)).toBe(UPLOAD_FAILED);
    expect(uploadErrorMessage(401)).toContain('sesión');
    expect(uploadErrorMessage(422)).toContain('No pudimos aceptar');
  });
  it('trackTokenStatus anota el estado del pedido de token, lo adjunta al error y siempre restaura fetch', async () => {
    const real = vi.fn(async () => new Response('{}', { status: 429 }));
    const target = { fetch: real as unknown as typeof fetch };
    const err = await trackTokenStatus(target, '/api/admin/blob-upload', async () => {
      await target.fetch('/otra-cosa');
      await target.fetch('/api/admin/blob-upload');
      throw new Error('Failed to retrieve the client token');
    }).catch((e) => e);
    expect(err).toBeInstanceOf(UploadError);
    expect(err.status).toBe(429);
    expect(target.fetch).toBe(real);
    expect(await trackTokenStatus(target, '/x', async () => 5)).toBe(5);
    const net = await trackTokenStatus(target, '/x', async () => { throw new Error('red'); }).catch((e) => e);
    expect(net.status).toBeNull();
  });
  it('el .mov explica cómo grabarlo compatible en el iPhone, sin nombrar formatos', () => {
    for (const f of [{ name: 'IMG_1.MOV', type: '', size: 5 }, { name: 'a', type: 'video/quicktime', size: 5 }]) {
      const c = classifyFile(f);
      expect(c).toEqual({ ok: false, message: MOV_MESSAGE });
    }
    // tres pasos cortos, sin nombrar formatos
    expect(MOV_MESSAGE).toContain('3 pasos');
    expect(MOV_STEPS).toHaveLength(3);
    expect(MOV_STEPS[0]).toContain('Ajustes');
    expect(MOV_STEPS[1]).toContain('Más compatible');
    expect([MOV_MESSAGE, ...MOV_STEPS].join(' ')).not.toMatch(/mp4|mov|\bpx\b/i);
    expect(MOV_HELP_MESSAGE).toBe('Necesito ayuda para subir un video del iPhone');
  });
});
