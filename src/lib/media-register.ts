// Verificación server-side de los archivos que el navegador subió directo a Blob, antes de registrarlos en la base.
// El navegador no es de fiar: acá se comprueba que la URL sea de NUESTRO store, el tamaño y el tipo reales (head),
// y que los primeros bytes (magic number) coincidan con el tipo declarado. Sin imports de Astro.
import type { BlobStore } from './blob-store';
import { KIND_RULES, MAX_DIMENSION, parseMediaPathname, type MediaKind } from './media-rules';
import { sniffMedia } from './media-sniff';

export type FileField = 'src' | 'thumb_src' | 'poster';
export type FileErrorCode = 'foreign_url' | 'not_found' | 'too_large' | 'bad_type' | 'mismatch' | 'unreadable' | 'non_canonical' | 'duplicate_urls' | 'too_big_dimensions';

export interface FileError { field: FileField; code: FileErrorCode; message: string }
export interface VerifiedFile { field: FileField; url: string; size: number; mime: string; width?: number; height?: number }

const MB = 1024 * 1024;
const KIND_LABEL: Record<MediaKind, string> = { img: 'La foto', thumb: 'La miniatura', poster: 'La imagen de portada', video: 'El video' };
const maxLabel = (bytes: number) => (bytes >= MB ? `${Math.round(bytes / MB)} MB` : `${Math.round(bytes / 1024)} KB`);

/**
 * Valida que `raw` sea una URL de un archivo de nuestro store: https, host EXACTO del store, sin usuario, puerto,
 * query ni fragmento, y una ruta `media/<clase>/<nombre>.<ext>` sin `%`, `..` ni separadores raros.
 * Devuelve la URL normalizada y la ruta, o null.
 */
export function parseStoreUrl(raw: unknown, host: string, kind: MediaKind): { href: string; pathname: string } | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 500 || /[\s\\]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== host.toLowerCase() || u.username || u.password || u.port || u.search || u.hash) return null;
  if (u.pathname.includes('%')) return null;
  const pathname = u.pathname.slice(1);
  const parsed = parseMediaPathname(pathname);
  if (!parsed || parsed.kind !== kind) return null;
  return { href: u.href, pathname };
}

const roleKind = (field: FileField, type: 'image' | 'video'): MediaKind => (field === 'src' ? (type === 'image' ? 'img' : 'video') : field === 'thumb_src' ? 'thumb' : 'poster');
const fail = (field: FileField, code: FileErrorCode, message: string): { ok: false; error: FileError } => ({ ok: false, error: { field, code, message } });

/** Verifica un archivo: URL del store, head (tamaño y Content-Type reales), magic number y dimensiones. */
export async function verifyFile(store: BlobStore, field: FileField, rawUrl: string, kind: MediaKind): Promise<{ ok: true; file: VerifiedFile } | { ok: false; error: FileError }> {
  const label = KIND_LABEL[kind];
  const parsed = parseStoreUrl(rawUrl, store.host, kind);
  if (!parsed) return fail(field, 'foreign_url', `${label}: la dirección no es de nuestro almacenamiento. Volvé a subir el archivo.`);

  // La URL se guarda y se borra tal como la normaliza el store: un alias (mayúsculas, :443, /./) podría apuntar a un
  // blob que ya usa otra fila y esquivar las comprobaciones de uso. Solo se acepta la forma canónica.
  if (parsed.href !== rawUrl) return fail(field, 'non_canonical', `${label}: la dirección no está en su forma exacta. Volvé a subir el archivo.`);

  const info = await store.head(parsed.href);
  if (!info) return fail(field, 'not_found', `${label}: no encontramos el archivo subido (puede que la subida se haya cortado). Volvé a elegirlo.`);
  // La respuesta de head también tiene que ser del mismo host y de la misma ruta.
  if (!parseStoreUrl(info.url, store.host, kind) || info.pathname !== parsed.pathname) return fail(field, 'foreign_url', `${label}: la dirección no es de nuestro almacenamiento. Volvé a subir el archivo.`);

  const rule = KIND_RULES[kind];
  if (info.size <= 0 || info.size > rule.maxBytes) return fail(field, 'too_large', `${label} pesa más de ${maxLabel(rule.maxBytes)}${kind === 'video' ? '. Exportalo con menos calidad o recortalo.' : '.'}`);

  const declared = info.contentType.split(';')[0]!.trim().toLowerCase();
  if (!rule.mimes.includes(declared)) return fail(field, 'bad_type', `${label}: el formato (${declared || 'desconocido'}) no está permitido.`);
  // El tipo declarado tiene que ser el que corresponde a la extensión de la ruta (un .jpg no puede ser image/webp).
  if (declared !== parseMediaPathname(parsed.pathname)?.mime) return fail(field, 'mismatch', `${label}: el tipo (${declared}) no coincide con la extensión del archivo.`);

  const bytes = await store.readStart(info.url);
  // Un fallo de lectura (aun tras reintentos) puede ser transitorio: NO prueba que el archivo sea malo.
  if (!bytes || bytes.length === 0) return fail(field, 'unreadable', `${label}: no pudimos leer el archivo subido en este momento. Probá guardar de nuevo en un minuto.`);
  const real = sniffMedia(bytes);
  if (!real || real.mime !== declared) {
    return fail(field, 'mismatch', `${label}: el contenido no coincide con el tipo de archivo (${declared}). Solo se aceptan fotos y videos reales.`);
  }
  if ((real.width ?? 0) > MAX_DIMENSION || (real.height ?? 0) > MAX_DIMENSION) return fail(field, 'too_big_dimensions', `${label}: las dimensiones son demasiado grandes.`);
  return { ok: true, file: { field, url: parsed.href, size: info.size, mime: real.mime, width: real.width, height: real.height } };
}

export interface RegisterFiles { type: 'image' | 'video'; src: string; thumb_src: string | null; poster: string | null }

/** URLs del store (válidas por forma) de un registro: las únicas que el servidor puede llegar a borrar. */
export function ownedUrls(store: BlobStore, f: RegisterFiles): string[] {
  const out: string[] = [];
  for (const [field, raw] of [['src', f.src], ['thumb_src', f.thumb_src], ['poster', f.poster]] as const) {
    if (!raw) continue;
    const p = parseStoreUrl(raw, store.host, roleKind(field, f.type));
    if (p) out.push(p.href);
  }
  return [...new Set(out)];
}

/** Verifica todos los archivos de un registro. Falla en el primero que no cumple. */
export async function verifyRegistration(store: BlobStore, f: RegisterFiles): Promise<{ ok: true; files: VerifiedFile[] } | { ok: false; error: FileError }> {
  const wanted: [FileField, string][] = [['src', f.src]];
  if (f.thumb_src) wanted.push(['thumb_src', f.thumb_src]);
  if (f.poster) wanted.push(['poster', f.poster]);
  if (new Set(wanted.map(([, u]) => u)).size !== wanted.length) return { ok: false, error: { field: 'src', code: 'duplicate_urls', message: 'Los archivos no pueden repetirse.' } };
  const files: VerifiedFile[] = [];
  for (const [field, url] of wanted) {
    const r = await verifyFile(store, field, url, roleKind(field, f.type));
    if (!r.ok) return r;
    files.push(r.file);
  }
  return { ok: true, files };
}

/** Fallos que prueban que el archivo es inválido (el único caso en que se puede borrar el blob). Los transitorios no. */
export const INVALID_FILE_CODES: readonly FileErrorCode[] = ['mismatch', 'bad_type', 'too_large', 'too_big_dimensions'];
