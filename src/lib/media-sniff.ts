// Identifica el tipo real de un archivo por sus primeros bytes (magic number), sin confiar en la extensión
// ni en el Content-Type que declaró quien lo subió. Sin imports de Node: corre en el navegador y en el servidor.

/** Cuántos bytes hay que leer para identificar el tipo (y, en WebP, las dimensiones). */
export const SNIFF_BYTES = 64;

export interface Sniffed { mime: string; width?: number; height?: number }

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const u16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u24 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);

// Lista blanca de marcas `ftyp` de un mp4 de video normal. Cualquier otra (HEIC, AVIF, QuickTime, audio M4A/M4B,
// 3GP, CRX, F4V...) se rechaza: el contenedor es parecido pero no es lo que la galería sabe reproducir.
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'dash']);

/** Dimensiones de un WebP (VP8, VP8L o VP8X) a partir de la cabecera. */
function webpSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 30) return null;
  const chunk = ascii(b, 12, 16);
  if (chunk === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: u16(b, 26) & 0x3fff, height: u16(b, 28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    return {
      width: 1 + (((b[22]! & 0x3f) << 8) | b[21]!),
      height: 1 + (((b[24]! & 0x0f) << 10) | (b[23]! << 2) | ((b[22]! & 0xc0) >> 6)),
    };
  }
  if (chunk === 'VP8X') return { width: 1 + u24(b, 24), height: 1 + u24(b, 27) };
  return null;
}

/** Devuelve el tipo real, o null si no es ninguno de los que aceptamos (JPEG, PNG, WebP, MP4, WebM). */
export function sniffMedia(bytes: Uint8Array): Sniffed | null {
  const b = bytes.subarray(0, SNIFF_BYTES);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg' };
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return { mime: 'image/png' };
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') {
    const size = webpSize(b);
    return size ? { mime: 'image/webp', ...size } : { mime: 'image/webp' };
  }
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') return MP4_BRANDS.has(ascii(b, 8, 12)) ? { mime: 'video/mp4' } : null;
  // EBML: lo comparten WebM y Matroska; el DocType "webm" va en la cabecera.
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return ascii(b, 4, b.length).includes('webm') ? { mime: 'video/webm' } : null;
  return null;
}
