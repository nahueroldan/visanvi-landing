import type { BlobStore, ListedBlob, StoredBlob } from '../../src/lib/blob-store';

// Cabeceras mínimas (los primeros bytes) de cada formato, para probar el magic number.
const pad = (a: number[], n = 64) => Uint8Array.from([...a, ...Array(Math.max(0, n - a.length)).fill(0)]);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

export const jpegBytes = () => pad([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...ascii('JFIF')]);
export const pngBytes = () => pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const exeBytes = () => pad([...ascii('MZ'), 0x90, 0, 3, 0, 0, 0]);
export const mp4Bytes = (brand = 'isom') => pad([0, 0, 0, 0x18, ...ascii('ftyp'), ...ascii(brand), 0, 0, 2, 0]);
export const webmBytes = (doctype = 'webm') => pad([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84, ...ascii(doctype)]);

/** WebP con cabecera real de VP8 (lossy), VP8L (lossless) o VP8X (extendido) para el ancho y alto dados. */
export function webpBytes(width = 1600, height = 1000, kind: 'VP8 ' | 'VP8L' | 'VP8X' = 'VP8 '): Uint8Array {
  const head = [...ascii('RIFF'), ...le32(1000), ...ascii('WEBP'), ...ascii(kind), ...le32(100)];
  if (kind === 'VP8 ') return pad([...head, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, width & 255, width >> 8, height & 255, height >> 8]);
  if (kind === 'VP8L') {
    const w = width - 1, h = height - 1;
    return pad([...head, 0x2f, w & 255, ((w >> 8) & 0x3f) | ((h & 3) << 6), (h >> 2) & 255, (h >> 10) & 0x0f]);
  }
  const w = width - 1, h = height - 1;
  return pad([...head, 0x08, 0, 0, 0, w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255]);
}

export const STORE_HOST = 'teststore123.public.blob.vercel-storage.com';
export const TOKEN = 'vercel_blob_rw_teststore123_secretsecret456';
export const blobUrl = (pathname: string, host = STORE_HOST) => `https://${host}/${pathname}`;

export interface FakeFile { size?: number; contentType: string; bytes: Uint8Array; uploadedAt?: Date }

/** Store en memoria con la misma interfaz que el real. Registra qué se borró y qué se consultó. */
export function fakeStore(files: Record<string, FakeFile> = {}, pageSize = 2) {
  // Como el store real: las URLs se indexan y consultan en su forma canónica (host en minúsculas, sin :443, sin /./).
  // Así un alias apunta al MISMO blob y los tests detectan que borrar por alias borraría un blob ajeno.
  const canon = (u: string) => new URL(u).href;
  const map = new Map<string, FakeFile>(Object.entries(files).map(([p, f]) => [canon(blobUrl(p)), f]));
  const calls = { head: [] as string[], readStart: [] as string[], del: [] as string[], list: 0 };
  const pathOf = (url: string) => new URL(url).pathname.slice(1);
  const store: BlobStore = {
    host: STORE_HOST,
    async head(url): Promise<StoredBlob | null> {
      calls.head.push(url);
      const f = map.get(canon(url));
      return f ? { url: canon(url), pathname: pathOf(url), size: f.size ?? f.bytes.length, contentType: f.contentType } : null;
    },
    async readStart(url) {
      calls.readStart.push(url);
      return map.get(canon(url))?.bytes ?? null;
    },
    async del(urls) {
      for (const u of urls) { calls.del.push(u); map.delete(canon(u)); }
    },
    async list({ prefix, cursor }) {
      calls.list++;
      const all: ListedBlob[] = [...map.entries()]
        .filter(([u]) => pathOf(u).startsWith(prefix))
        .map(([url, f]) => ({ url, pathname: pathOf(url), size: f.size ?? f.bytes.length, uploadedAt: f.uploadedAt ?? new Date() }));
      const start = Number(cursor ?? 0);
      const page = all.slice(start, start + pageSize);
      return { blobs: page, cursor: String(start + pageSize), hasMore: start + pageSize < all.length };
    },
  };
  return { store, map, calls, add: (p: string, f: FakeFile) => map.set(canon(blobUrl(p)), f), has: (p: string) => map.has(canon(blobUrl(p))) };
}
