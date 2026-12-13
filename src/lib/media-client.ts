// Preparación de fotos y videos en el NAVEGADOR antes de subirlos a Blob. Sin imports de Node ni de Astro.
// Arriba, las funciones puras (dimensiones, tipos, límites, nombres, mensajes): se prueban con Vitest.
// Abajo, la parte que toca canvas y el DOM, aislada y mínima: solo corre en un navegador.
import {
  EXT_BY_MIME, IMAGE_MAX_SIDE, JPEG_QUALITY, MAX_VIDEO_BYTES, MAX_VIDEO_SECONDS, THUMB_MAX_SIDE, VIDEO_MIMES, WEBP_QUALITY,
  type MediaKind, type UploadPayload,
} from './media-rules';

// ---------------------------------------------------------------------------
// Funciones puras
// ---------------------------------------------------------------------------

export interface Size { width: number; height: number }

/** Escala para que el lado largo no pase de `maxSide`. Nunca agranda y nunca devuelve menos de 1 px. */
export function fitWithin(width: number, height: number, maxSide: number): Size {
  if (!(width > 0) || !(height > 0)) throw new RangeError('Dimensiones inválidas');
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const EXT_TO_MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', heic: 'image/heic', heif: 'image/heif' };

/** El tipo se decide por el `type` del archivo; si el sistema no lo informa (pasa en algunos Android) se usa la extensión. */
export function detectMime(file: { type: string; name: string }): string {
  const declared = file.type.trim().toLowerCase();
  if (declared) return declared === 'image/jpg' ? 'image/jpeg' : declared;
  return EXT_TO_MIME[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? '';
}

/** Entradas que acepta el selector de archivos (el servidor igual no confía en esto). */
export const IMAGE_INPUT_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ACCEPT = [...IMAGE_INPUT_MIMES, ...VIDEO_MIMES].join(',');

/** El iPhone graba .mov (QuickTime) por defecto: se explica cómo conseguir un mp4. */
export const MOV_MESSAGE =
  'Este video es .mov (el formato que graba el iPhone) y no se puede subir. Mandalo como mp4: en el iPhone, Ajustes > Cámara > Formatos > "Más compatible" y grabalo de nuevo; o abrí el video, tocá Compartir y elegí "Más compatible" (o "Compatible") antes de enviarlo. También sirve exportarlo como mp4 desde la computadora.';

export type Classified = { ok: true; kind: 'image' | 'video'; mime: string } | { ok: false; message: string };

export function classifyFile(file: { type: string; name: string; size: number }): Classified {
  const mime = detectMime(file);
  if ((IMAGE_INPUT_MIMES as readonly string[]).includes(mime)) return { ok: true, kind: 'image', mime };
  if ((VIDEO_MIMES as readonly string[]).includes(mime)) return { ok: true, kind: 'video', mime };
  if (mime === 'image/heic' || mime === 'image/heif') return { ok: false, message: 'Las fotos HEIC no se pueden subir. Exportala como JPG o elegí la opción "Más compatible" en los ajustes de la cámara.' };
  if (mime === 'video/quicktime') return { ok: false, message: MOV_MESSAGE };
  return { ok: false, message: 'Ese tipo de archivo no se puede subir. Elegí una foto (JPG, PNG o WebP) o un video (mp4 o webm).' };
}

/** Límites del video que se pueden revisar antes de decodificarlo (tamaño) y con sus metadatos (duración). */
export function checkVideoSize(size: number): string | null {
  return size > MAX_VIDEO_BYTES ? 'El video pesa más de 30 MB. Exportalo con menos calidad o recortalo e intentá de nuevo.' : null;
}
export function checkVideoDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return VIDEO_UNREADABLE;
  return seconds > MAX_VIDEO_SECONDS ? 'El video dura más de 45 segundos. Recortalo e intentá de nuevo.' : null;
}
export const VIDEO_UNREADABLE = 'No pudimos leer este video: probá exportarlo como mp4.';
export const IMAGE_UNREADABLE = 'No pudimos leer esta foto. Probá con otra o exportala como JPG.';

export interface OutputFormat { mime: 'image/webp' | 'image/jpeg'; quality: number; ext: 'webp' | 'jpg' }
export const WEBP_OUTPUT: OutputFormat = { mime: 'image/webp', quality: WEBP_QUALITY, ext: 'webp' };
export const JPEG_OUTPUT: OutputFormat = { mime: 'image/jpeg', quality: JPEG_QUALITY, ext: 'jpg' };

/** Safari y otros navegadores antiguos devuelven PNG cuando no saben codificar WebP: en ese caso se usa JPEG. */
export const pickOutput = (producedType: string): OutputFormat => (producedType === 'image/webp' ? WEBP_OUTPUT : JPEG_OUTPUT);

/** Dimensiones de la foto subida y de su miniatura, a partir de las originales. */
export function planImage(width: number, height: number): { main: Size; thumb: Size } {
  return { main: fitWithin(width, height, IMAGE_MAX_SIDE), thumb: fitWithin(width, height, THUMB_MAX_SIDE) };
}

/** Ruta en el store: `media/<clase>/<nombre aleatorio>.<ext>`. No se usa el nombre original del archivo (privacidad). */
export function buildPathname(kind: MediaKind, mime: string, random: Uint8Array = crypto.getRandomValues(new Uint8Array(9))): string {
  const ext = EXT_BY_MIME[mime];
  if (!ext) throw new Error(`Tipo no soportado: ${mime}`);
  const name = [...random].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `media/${kind}/${name}.${ext}`;
}

/** Datos que acompañan el pedido del token (el servidor los vuelve a comparar con sus reglas). */
export const uploadPayload = (blob: { type: string; size: number }): string => JSON.stringify({ contentType: blob.type, size: blob.size } satisfies UploadPayload);

export interface PreparedFile { blob: Blob; mime: string; kind: MediaKind }
export interface PreparedMedia { type: 'image' | 'video'; width: number; height: number; files: Record<'src' | 'thumb_src' | 'poster', PreparedFile | undefined> }
export interface UploadOpts { contentType: string; clientPayload: string; onProgress?: (loaded: number, total: number) => void }
export type UploadFn = (pathname: string, body: Blob, opts: UploadOpts) => Promise<{ url: string }>;

/** Porcentaje (0-100) del conjunto: bytes de los archivos ya subidos más lo cargado del actual. */
export function overallPercent(totalBytes: number, doneBytes: number, currentLoaded: number): number {
  if (!(totalBytes > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round(((doneBytes + currentLoaded) / totalBytes) * 100)));
}

/** Sube cada archivo preparado con `upload` (el del SDK, inyectado) y devuelve las URLs por campo. Falla con el primer error. */
export async function uploadPrepared(prepared: PreparedMedia, upload: UploadFn, random?: () => Uint8Array, onPercent?: (percent: number) => void): Promise<{ src: string; thumb_src: string; poster: string }> {
  const out = { src: '', thumb_src: '', poster: '' };
  const fields = (['src', 'thumb_src', 'poster'] as const).filter((f) => prepared.files[f]);
  const totalBytes = fields.reduce((n, f) => n + prepared.files[f]!.blob.size, 0);
  let done = 0;
  onPercent?.(0);
  for (const field of fields) {
    const f = prepared.files[field]!;
    const pathname = buildPathname(f.kind, f.mime, random?.());
    const r = await upload(pathname, f.blob, {
      contentType: f.mime,
      clientPayload: uploadPayload({ type: f.mime, size: f.blob.size }),
      onProgress: (loaded) => onPercent?.(overallPercent(totalBytes, done, loaded)),
    });
    done += f.blob.size;
    onPercent?.(overallPercent(totalBytes, done, 0));
    out[field] = r.url;
  }
  return out;
}

/** Error de subida con el estado HTTP que respondió el servidor al pedir el token (el SDK lo pierde). */
export class UploadError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message);
  }
}

export const UPLOAD_RATE_LIMITED = 'Subiste muchos archivos esta hora: esperá un rato o probá con menos; cada foto cuenta doble.';
export const UPLOAD_SESSION_EXPIRED = 'Tu sesión venció. Volvé a entrar y subí el archivo de nuevo.';
export const UPLOAD_REJECTED = 'El servidor no aceptó este archivo (tipo o tamaño fuera de lo permitido). Probá con otro.';

/** Mensaje según el estado del pedido de token: 429 no es un error de red. */
export function uploadErrorMessage(status: number | null): string {
  if (status === 429) return UPLOAD_RATE_LIMITED;
  if (status === 401) return UPLOAD_SESSION_EXPIRED;
  if (status === 400 || status === 422) return UPLOAD_REJECTED;
  if (status === 503) return 'La subida no está configurada. Avisale al desarrollador.';
  return UPLOAD_FAILED;
}

/**
 * Corre `fn` anotando el estado HTTP de las respuestas de `endpoint` (el pedido de token) con un `fetch` envuelto
 * y siempre lo restaura. Si `fn` falla, lanza un `UploadError` con ese estado.
 */
export async function trackTokenStatus<T>(target: { fetch: typeof fetch }, endpoint: string, fn: () => Promise<T>): Promise<T> {
  const original = target.fetch;
  let status: number | null = null;
  target.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await original.call(target, input, init);
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (u.includes(endpoint)) status = res.status;
    return res;
  }) as typeof fetch;
  try {
    return await fn();
  } catch (e) {
    throw new UploadError(e instanceof Error ? e.message : 'error', status);
  } finally {
    target.fetch = original;
  }
}

export const UPLOAD_FAILED = 'No pudimos subir el archivo. Revisá la conexión y probá de nuevo.';

// ---------------------------------------------------------------------------
// Navegador: canvas y DOM (no se prueba con Vitest; se verifica a mano en el navegador)
// ---------------------------------------------------------------------------

type Drawable = ImageBitmap | HTMLVideoElement;

function canvasBlob(source: Drawable, size: Size, format: OutputFormat): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(source, 0, 0, size.width, size.height);
  return new Promise((resolve) => canvas.toBlob(resolve, format.mime, format.quality));
}

/** Codifica en WebP y, si el navegador devuelve otro tipo, en JPEG. Pasar por el canvas descarta EXIF y GPS. */
async function encode(source: Drawable, size: Size): Promise<{ blob: Blob; format: OutputFormat }> {
  let blob = await canvasBlob(source, size, WEBP_OUTPUT);
  let format = blob ? pickOutput(blob.type) : JPEG_OUTPUT;
  if (!blob || format !== WEBP_OUTPUT) {
    blob = await canvasBlob(source, size, JPEG_OUTPUT);
    format = JPEG_OUTPUT;
  }
  if (!blob || blob.type !== format.mime) throw new Error(IMAGE_UNREADABLE);
  return { blob, format };
}

/** Foto -> imagen de hasta 1600 px y miniatura de 480 px (orientación EXIF aplicada, metadatos fuera). */
export async function prepareImage(file: File): Promise<PreparedMedia> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error(IMAGE_UNREADABLE);
    }
  }
  try {
    const plan = planImage(bitmap.width, bitmap.height);
    const main = await encode(bitmap, plan.main);
    const thumb = await encode(bitmap, plan.thumb);
    return {
      type: 'image', width: plan.main.width, height: plan.main.height,
      files: { src: { blob: main.blob, mime: main.format.mime, kind: 'img' }, thumb_src: { blob: thumb.blob, mime: thumb.format.mime, kind: 'thumb' }, poster: undefined },
    };
  } finally {
    bitmap.close();
  }
}

const once = (el: HTMLElement, ok: string, bad = 'error', ms = 15000) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(VIDEO_UNREADABLE)), ms);
    el.addEventListener(ok, () => { clearTimeout(t); resolve(); }, { once: true });
    el.addEventListener(bad, () => { clearTimeout(t); reject(new Error(VIDEO_UNREADABLE)); }, { once: true });
  });

/** Video -> mismo archivo (sin transcodificar) más una portada WebP del segundo 1. Rechaza lo que el navegador no decodifica. */
export async function prepareVideo(file: File, mime: string): Promise<PreparedMedia> {
  const sizeError = checkVideoSize(file.size);
  if (sizeError) throw new Error(sizeError);
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    video.src = url;
    await once(video, 'loadedmetadata');
    const durationError = checkVideoDuration(video.duration);
    if (durationError) throw new Error(durationError);
    if (!(video.videoWidth > 0 && video.videoHeight > 0)) throw new Error(VIDEO_UNREADABLE);
    video.currentTime = Math.min(1, video.duration / 2);
    await once(video, 'seeked');
    const size = fitWithin(video.videoWidth, video.videoHeight, IMAGE_MAX_SIDE);
    const poster = await encode(video, size);
    return {
      type: 'video', width: video.videoWidth, height: video.videoHeight,
      files: { src: { blob: file, mime, kind: 'video' }, thumb_src: undefined, poster: { blob: poster.blob, mime: poster.format.mime, kind: 'poster' } },
    };
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
  }
}

/** Punto de entrada del formulario: clasifica, valida y prepara el archivo elegido. Lanza `Error` con un mensaje claro. */
export async function prepareFile(file: File): Promise<PreparedMedia> {
  const c = classifyFile(file);
  if (!c.ok) throw new Error(c.message);
  return c.kind === 'image' ? prepareImage(file) : prepareVideo(file, c.mime);
}
