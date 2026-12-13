// Acceso al store de Vercel Blob (archivos del panel). Es lo único que importa `@vercel/blob`; los tests lo mockean.
// Sin BLOB_READ_WRITE_TOKEN no hay store: el panel muestra "Subida no configurada" y nada se rompe.
import { SNIFF_BYTES } from './media-sniff';

type Env = Record<string, string | undefined>;

export interface StoredBlob { url: string; pathname: string; size: number; contentType: string }
export interface ListedBlob { url: string; pathname: string; size: number; uploadedAt: Date }

export interface BlobStore {
  /** Host (en minúsculas) de las URLs públicas de ESTE store: es lo único que se acepta como origen de un archivo. */
  host: string;
  /** Metadatos reales del blob (tamaño y Content-Type). null si no existe. La consulta va a la API de Vercel, no a la URL. */
  head(url: string): Promise<StoredBlob | null>;
  /** Primeros bytes del archivo (Range), para verificar el magic number. */
  readStart(url: string, bytes?: number): Promise<Uint8Array | null>;
  del(urls: string[]): Promise<void>;
  list(opts: { prefix: string; cursor?: string }): Promise<{ blobs: ListedBlob[]; cursor?: string; hasMore: boolean }>;
}

const TOKEN_RE = /^vercel_blob_rw_([A-Za-z0-9]+)_[A-Za-z0-9]+$/;

/** Id del store dentro del token (`vercel_blob_rw_<storeId>_<secreto>`). */
export const storeIdFromToken = (token: string | undefined): string | null => (token ? (TOKEN_RE.exec(token.trim())?.[1] ?? null) : null);

/**
 * Host de las URLs públicas del store. Sale de BLOB_PUBLIC_BASE_URL (https, sin ruta) si está definida;
 * si no, se deriva del id del store en el token: `<id en minúsculas>.public.blob.vercel-storage.com`.
 */
export function blobHost(env: Env): string | null {
  const base = env.BLOB_PUBLIC_BASE_URL?.trim();
  if (base) {
    try {
      const u = new URL(base);
      if (u.protocol === 'https:' && !u.username && !u.password && !u.port && (u.pathname === '/' || u.pathname === '')) return u.hostname.toLowerCase();
    } catch {
      /* se ignora: sin host válido no hay subida */
    }
    return null;
  }
  const id = storeIdFromToken(env.BLOB_READ_WRITE_TOKEN);
  return id ? `${id.toLowerCase()}.public.blob.vercel-storage.com` : null;
}

/** true si hay token y host válidos: con eso el panel ofrece la subida. */
export const blobConfigured = (env: Env): boolean => storeIdFromToken(env.BLOB_READ_WRITE_TOKEN) !== null && blobHost(env) !== null;

const RANGE_TIMEOUT_MS = 8000;
export const READ_RETRIES = 2;
export const READ_RETRY_MS = 600;

/** Lee como máximo `bytes` bytes del cuerpo y cancela el resto (por si el servidor ignora el Range). */
async function readFirst(res: Response, bytes: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const out = new Uint8Array(bytes);
  let n = 0;
  while (n < bytes) {
    const { done, value } = await reader.read();
    if (done) break;
    const take = Math.min(value.length, bytes - n);
    out.set(value.subarray(0, take), n);
    n += take;
  }
  await reader.cancel().catch(() => {});
  return out.subarray(0, n);
}

/** Cliente real. null si falta o es inválida la configuración. */
export function createBlobStore(env: Env, fetchImpl: typeof fetch = fetch, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): BlobStore | null {
  const token = env.BLOB_READ_WRITE_TOKEN?.trim();
  const host = blobHost(env);
  if (!token || !host || !blobConfigured(env)) return null;
  const sdk = () => import('@vercel/blob');
  return {
    host,
    async head(url) {
      const { head, BlobNotFoundError } = await sdk();
      try {
        const h = await head(url, { token });
        return { url: h.url, pathname: h.pathname, size: h.size, contentType: h.contentType };
      } catch (e) {
        if (e instanceof BlobNotFoundError) return null;
        throw e;
      }
    },
    async readStart(url, bytes = SNIFF_BYTES) {
      // Solo se llega acá con una URL ya validada contra el host del store. Sin redirecciones.
      // Recién subido, el CDN puede tardar en verlo (404) o fallar (5xx): se reintenta 2 veces con una pausa corta.
      for (let attempt = 0; attempt <= READ_RETRIES; attempt++) {
        if (attempt > 0) await sleep(READ_RETRY_MS);
        try {
          const res = await fetchImpl(url, { headers: { Range: `bytes=0-${bytes - 1}` }, redirect: 'manual', signal: AbortSignal.timeout(RANGE_TIMEOUT_MS) });
          if (res.status === 200 || res.status === 206) return await readFirst(res, bytes);
          await res.body?.cancel().catch(() => {});
          if (res.status !== 404 && res.status < 500) return null; // redirección o 4xx definitivo
        } catch {
          /* red o timeout: se reintenta */
        }
      }
      return null;
    },
    async del(urls) {
      if (urls.length === 0) return;
      const { del } = await sdk();
      await del(urls, { token });
    },
    async list({ prefix, cursor }) {
      const { list } = await sdk();
      const r = await list({ token, prefix, cursor, limit: 1000 });
      return {
        blobs: r.blobs.map((b) => ({ url: b.url, pathname: b.pathname, size: b.size, uploadedAt: b.uploadedAt })),
        cursor: r.cursor,
        hasMore: r.hasMore,
      };
    },
  };
}
