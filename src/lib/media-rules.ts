// Reglas de la subida de media compartidas entre el navegador (media-client.ts) y el servidor
// (blob-upload, registro y purga). Sin imports de Node ni de Astro: corre en los dos lados.

export const IMAGE_MIMES = ['image/webp', 'image/jpeg'] as const;
export const VIDEO_MIMES = ['video/mp4', 'video/webm'] as const;

/** Tipos de archivo que viajan a Blob: `img` y `thumb` son la foto, `video` y `poster` el video y su imagen. */
export const MEDIA_KINDS = ['img', 'thumb', 'video', 'poster'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const MAX_VIDEO_BYTES = 30 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 45;
export const IMAGE_MAX_SIDE = 1600;
export const THUMB_MAX_SIDE = 480;
export const WEBP_QUALITY = 0.82;
export const JPEG_QUALITY = 0.85;
/** Dimensiones máximas que acepta el servidor (la subida real nunca pasa de IMAGE_MAX_SIDE). */
export const MAX_DIMENSION = 4096;

export interface KindRule { mimes: readonly string[]; maxBytes: number }
/** Tope de tamaño y tipos permitidos por clase de archivo (lo que fija el token de subida y revisa el registro). */
export const KIND_RULES: Record<MediaKind, KindRule> = {
  img: { mimes: IMAGE_MIMES, maxBytes: 3 * 1024 * 1024 },
  thumb: { mimes: IMAGE_MIMES, maxBytes: 400 * 1024 },
  poster: { mimes: IMAGE_MIMES, maxBytes: 3 * 1024 * 1024 },
  video: { mimes: VIDEO_MIMES, maxBytes: MAX_VIDEO_BYTES },
};

export const EXT_BY_MIME: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'video/webm': 'webm' };

/** Rutas aceptadas dentro del store: `media/<clase>/<nombre>.<ext>` (nombre sin `/`, `.` ni `%`). */
export const MEDIA_PATHNAME_RE = /^media\/(img|thumb|video|poster)\/[A-Za-z0-9][A-Za-z0-9_-]{0,119}\.(webp|jpg|mp4|webm)$/;
/** Antes de que el servidor agregue el sufijo aleatorio el nombre es más corto. */
const REQUEST_NAME_MAX = 80;

export interface ParsedPathname { kind: MediaKind; ext: string; mime: string }

/** Valida una ruta del store. Devuelve la clase, la extensión y el tipo que le corresponde, o null. */
export function parseMediaPathname(pathname: unknown, maxName = 120): ParsedPathname | null {
  if (typeof pathname !== 'string' || pathname.length > 200) return null;
  const m = MEDIA_PATHNAME_RE.exec(pathname);
  if (!m) return null;
  const kind = m[1] as MediaKind;
  const ext = m[2]!;
  const mime = Object.keys(EXT_BY_MIME).find((k) => EXT_BY_MIME[k] === ext)!;
  if (!KIND_RULES[kind].mimes.includes(mime)) return null;
  const name = pathname.split('/')[2]!.slice(0, -(ext.length + 1));
  return name.length <= maxName ? { kind, ext, mime } : null;
}

/** Ruta que pide el navegador (antes del sufijo aleatorio). */
export const parseRequestPathname = (pathname: unknown) => parseMediaPathname(pathname, REQUEST_NAME_MAX);

/** Datos que el navegador manda con el pedido del token para que el servidor los compare con las reglas. */
export interface UploadPayload { contentType: string; size: number }

export function parseUploadPayload(raw: string | null): UploadPayload | null {
  if (!raw || raw.length > 300) return null;
  try {
    const p = JSON.parse(raw) as Partial<UploadPayload>;
    if (typeof p.contentType !== 'string' || typeof p.size !== 'number' || !Number.isFinite(p.size) || p.size <= 0) return null;
    return { contentType: p.contentType, size: Math.floor(p.size) };
  } catch {
    return null;
  }
}
