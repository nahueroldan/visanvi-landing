// Reglas del endpoint de tokens de subida directa a Blob (sin imports de Astro: se prueba con Vitest).
// El navegador sube el archivo directo a Blob con un token que fija ESTE servidor: tipos, tamaño y ruta.
// No se usa `onUploadCompleted` (Vercel no puede llamar a localhost): el registro lo hace POST /api/admin/media.
import { createHash } from 'node:crypto';
import type { Db } from './db';
import { KIND_RULES, parseRequestPathname, parseUploadPayload } from './media-rules';
import { rateLimit } from './ratelimit';

export const UPLOAD_LIMIT = 30; // tokens (archivos) por hora y por usuaria
export const UPLOAD_WINDOW_SECONDS = 3600;
export const MAX_UPLOAD_BODY_BYTES = 4096;

/** Se lanza desde `onBeforeGenerateToken` para cortar con un estado HTTP y un código estable. */
export class UploadDenied extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfter?: number) {
    super(code);
  }
}

export interface UploadBody {
  type: 'blob.generate-client-token';
  payload: { pathname: string; clientPayload: string | null; multipart: boolean };
}

/** Solo se acepta el pedido de token. Cualquier otro evento (por ejemplo `blob.upload-completed`) se rechaza antes de llegar al SDK. */
export function parseUploadBody(raw: unknown): UploadBody | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as { type?: unknown; payload?: { pathname?: unknown; clientPayload?: unknown; multipart?: unknown } };
  if (b.type !== 'blob.generate-client-token' || !b.payload || typeof b.payload.pathname !== 'string') return null;
  const cp = b.payload.clientPayload;
  if (cp !== null && cp !== undefined && typeof cp !== 'string') return null;
  return { type: b.type, payload: { pathname: b.payload.pathname, clientPayload: (cp as string | null | undefined) ?? null, multipart: b.payload.multipart === true } };
}

/** Clave de rate limit por usuaria (hash del email: no se guarda el email en `rate_limits`). */
export const uploadLimitKey = (email: string): string => `upload:${createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 32)}`;

/**
 * Decide las restricciones del token para `pathname`, o lanza `UploadDenied`. Orden: sesión (la comprueba el endpoint),
 * ruta válida, tipo y tamaño declarados dentro de las reglas, y recién entonces el rate limit.
 */
export async function authorizeUpload(db: Db, email: string, pathname: string, clientPayload: string | null, now: Date) {
  const parsed = parseRequestPathname(pathname);
  if (!parsed) throw new UploadDenied(400, 'invalid_pathname');
  const declared = parseUploadPayload(clientPayload);
  if (!declared) throw new UploadDenied(400, 'invalid_payload');
  const rule = KIND_RULES[parsed.kind];
  if (declared.contentType !== parsed.mime || !rule.mimes.includes(declared.contentType)) throw new UploadDenied(422, 'type_not_allowed');
  if (declared.size > rule.maxBytes) throw new UploadDenied(422, 'too_large');
  const rl = await rateLimit(db, uploadLimitKey(email), UPLOAD_LIMIT, UPLOAD_WINDOW_SECONDS, now);
  if (!rl.allowed) throw new UploadDenied(429, 'rate_limited', rl.retryAfterSeconds);
  return {
    // Solo el tipo de ESTA ruta (el de la extensión), no todos los de la clase.
    allowedContentTypes: [parsed.mime],
    maximumSizeInBytes: rule.maxBytes,
    addRandomSuffix: true,
    allowOverwrite: false,
    // Sin onUploadCompleted: el registro es server-side y verifica el archivo.
    tokenPayload: null,
  };
}
