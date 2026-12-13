import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => {
  class BlobNotFoundError extends Error {}
  return { head: vi.fn(), del: vi.fn(), list: vi.fn(), BlobNotFoundError };
});
vi.mock('@vercel/blob', () => sdk);

import { blobConfigured, blobHost, createBlobStore, storeIdFromToken } from '../src/lib/blob-store';
import { STORE_HOST, TOKEN } from './helpers/media';

beforeEach(() => { sdk.head.mockReset(); sdk.del.mockReset(); sdk.list.mockReset(); });

describe('configuración', () => {
  it('el host sale del id del store dentro del token (en minúsculas)', () => {
    expect(storeIdFromToken(TOKEN)).toBe('teststore123');
    expect(blobHost({ BLOB_READ_WRITE_TOKEN: TOKEN })).toBe(STORE_HOST);
    expect(blobHost({ BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_AbCdEf9_secret1' })).toBe('abcdef9.public.blob.vercel-storage.com');
  });
  it('BLOB_PUBLIC_BASE_URL manda sobre el token y solo acepta https sin ruta ni credenciales', () => {
    expect(blobHost({ BLOB_READ_WRITE_TOKEN: TOKEN, BLOB_PUBLIC_BASE_URL: 'https://Cdn.Ejemplo.com/' })).toBe('cdn.ejemplo.com');
    for (const bad of ['http://cdn.ejemplo.com', 'https://cdn.ejemplo.com/media', 'https://u:p@cdn.ejemplo.com', 'https://cdn.ejemplo.com:8443', 'no es una url']) {
      expect([bad, blobHost({ BLOB_READ_WRITE_TOKEN: TOKEN, BLOB_PUBLIC_BASE_URL: bad })]).toEqual([bad, null]);
    }
  });
  it('sin token (o con uno mal formado) no hay store: "Subida no configurada"', () => {
    for (const env of [{}, { BLOB_READ_WRITE_TOKEN: '' }, { BLOB_READ_WRITE_TOKEN: 'cualquier-cosa' }, { BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw__x' }]) {
      expect(blobConfigured(env)).toBe(false);
      expect(createBlobStore(env)).toBeNull();
    }
    expect(blobConfigured({ BLOB_READ_WRITE_TOKEN: TOKEN })).toBe(true);
  });
});

describe('createBlobStore (SDK mockeado)', () => {
  const store = () => createBlobStore({ BLOB_READ_WRITE_TOKEN: TOKEN })!;

  it('head consulta la API del SDK con el token (no pide la URL) y devuelve null si no existe', async () => {
    sdk.head.mockResolvedValueOnce({ url: 'https://u/x', pathname: 'media/img/x.webp', size: 5, contentType: 'image/webp' });
    expect(await store().head('https://u/x')).toEqual({ url: 'https://u/x', pathname: 'media/img/x.webp', size: 5, contentType: 'image/webp' });
    expect(sdk.head).toHaveBeenCalledWith('https://u/x', { token: TOKEN });
    sdk.head.mockRejectedValueOnce(new sdk.BlobNotFoundError('no'));
    expect(await store().head('https://u/y')).toBeNull();
    sdk.head.mockRejectedValueOnce(new Error('caído'));
    await expect(store().head('https://u/z')).rejects.toThrow('caído');
  });

  it('del y list pasan el token; del vacío no llama al SDK', async () => {
    await store().del([]);
    expect(sdk.del).not.toHaveBeenCalled();
    await store().del(['https://u/a']);
    expect(sdk.del).toHaveBeenCalledWith(['https://u/a'], { token: TOKEN });
    sdk.list.mockResolvedValueOnce({ blobs: [{ url: 'https://u/a', downloadUrl: 'd', pathname: 'media/img/a.webp', size: 1, uploadedAt: new Date(0), etag: 'e' }], cursor: 'c', hasMore: true });
    expect(await store().list({ prefix: 'media/', cursor: 'k' })).toEqual({ blobs: [{ url: 'https://u/a', pathname: 'media/img/a.webp', size: 1, uploadedAt: new Date(0) }], cursor: 'c', hasMore: true });
    expect(sdk.list).toHaveBeenCalledWith({ token: TOKEN, prefix: 'media/', cursor: 'k', limit: 1000 });
  });

  it('readStart pide solo los primeros bytes, sin seguir redirecciones, y corta si el servidor ignora el Range', async () => {
    const body = new Uint8Array(500_000).fill(7);
    const f = vi.fn(async () => new Response(body, { status: 200 }));
    const s = createBlobStore({ BLOB_READ_WRITE_TOKEN: TOKEN }, f as unknown as typeof fetch)!;
    const bytes = await s.readStart(`https://${STORE_HOST}/media/img/a.webp`, 64);
    expect(bytes!.length).toBe(64);
    expect(f).toHaveBeenCalledWith(`https://${STORE_HOST}/media/img/a.webp`, expect.objectContaining({ headers: { Range: 'bytes=0-63' }, redirect: 'manual' }));
  });

  it('readStart devuelve null enseguida (sin reintentos) con redirecciones y 4xx definitivos', async () => {
    for (const status of [301, 302, 403, 416]) {
      const f = vi.fn(async () => new Response('x', { status }));
      const s = createBlobStore({ BLOB_READ_WRITE_TOKEN: TOKEN }, f as unknown as typeof fetch, async () => {})!;
      expect([status, await s.readStart(`https://${STORE_HOST}/media/img/a.webp`)]).toEqual([status, null]);
      expect([status, f.mock.calls.length]).toEqual([status, 1]);
    }
  });

  it('readStart reintenta 2 veces con pausa ante 404, 5xx o fallos de red, y se recupera', async () => {
    for (const bad of [() => new Response('x', { status: 404 }), () => new Response('x', { status: 503 }), () => { throw new TypeError('fetch failed'); }]) {
      const f = vi.fn().mockImplementationOnce(async () => bad()).mockImplementationOnce(async () => bad()).mockImplementation(async () => new Response(new Uint8Array(10).fill(1), { status: 206 }));
      const sleep = vi.fn(async () => {});
      const s = createBlobStore({ BLOB_READ_WRITE_TOKEN: TOKEN }, f as unknown as typeof fetch, sleep)!;
      expect((await s.readStart(`https://${STORE_HOST}/media/img/a.webp`, 10))!.length).toBe(10);
      expect(f).toHaveBeenCalledTimes(3);
      expect(sleep).toHaveBeenCalledTimes(2);
    }
  });

  it('readStart se rinde después de 3 intentos y devuelve null (el llamador no debe borrar el blob)', async () => {
    const f = vi.fn(async () => new Response('x', { status: 404 }));
    const s = createBlobStore({ BLOB_READ_WRITE_TOKEN: TOKEN }, f as unknown as typeof fetch, async () => {})!;
    expect(await s.readStart(`https://${STORE_HOST}/media/img/a.webp`)).toBeNull();
    expect(f).toHaveBeenCalledTimes(3);
  });
});
