// Cabeceras de seguridad del panel (/admin/** y /api/**). Las aplica el guard a TODA respuesta protegida (también a
// los errores) y vercel.json repite las compartidas con los mismos valores: tests/security-headers.test.ts verifica
// que no se contradigan. La CSP estricta vive solo acá: necesita saber qué estilo inline tiene la página de error.
import { createHash } from 'node:crypto';
import { ERROR_PAGE_CSS } from './http';

const sha256 = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;

/** Archivos del store público de Vercel Blob (fotos y videos que el panel muestra). */
export const BLOB_PUBLIC_HOSTS = 'https://*.public.blob.vercel-storage.com';

/**
 * Referrer-Policy: same-origin y NO no-referrer. Con no-referrer los navegadores mandan `Origin: null` en los POST
 * y el guard (verificación estricta de Origin) rechazaría todos los formularios del panel.
 */
export const PANEL_REFERRER_POLICY = 'same-origin';
/** Sin cámara, micrófono, ubicación ni pagos: el panel no los usa (las fotos se eligen con el selector de archivos). */
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=()';
export const HSTS = 'max-age=31536000';

/**
 * CSP del panel. Sin 'unsafe-inline' ni 'unsafe-eval': el panel no tiene scripts ni estilos inline (los scripts son
 * archivos propios y el CSS va en una hoja externa); la única excepción es el `<style>` fijo de la página de error,
 * autorizado por hash. `connect-src` incluye https://vercel.com porque `upload()` de @vercel/blob/client sube a
 * https://vercel.com/api/blob (defaultVercelBlobApiUrl en el SDK). `extraMediaOrigin` suma el host de BLOB_PUBLIC_BASE_URL.
 */
export function panelCsp(extraMediaOrigin?: string, dev = false): string {
  const blob = [BLOB_PUBLIC_HOSTS, extraMediaOrigin].filter(Boolean).join(' ');
  return [
    "default-src 'self'",
    "script-src 'self'",
    // Solo en `astro dev` (Vite inyecta estilos inline para el hot reload). Con 'unsafe-inline' el navegador ignora los hashes, por eso van excluyentes.
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' ${sha256(ERROR_PAGE_CSS)}`,
    `img-src 'self' data: blob: ${blob}`,
    `media-src 'self' blob: ${blob}`,
    "font-src 'self'",
    "connect-src 'self' https://vercel.com",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

/** Origen (https, sin ruta) de BLOB_PUBLIC_BASE_URL, o undefined si falta o no es válido. */
export function blobOrigin(raw: string | undefined): string | undefined {
  try {
    const u = new URL(raw ?? '');
    return u.protocol === 'https:' ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** `dev` solo lo pasa el middleware cuando corre `astro dev`; en producción siempre es false. */
export function panelHeaders(env: { BLOB_PUBLIC_BASE_URL?: string } = {}, dev = false): Record<string, string> {
  return {
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': PANEL_REFERRER_POLICY,
    'Permissions-Policy': PERMISSIONS_POLICY,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Strict-Transport-Security': HSTS,
    'Content-Security-Policy': panelCsp(blobOrigin(env.BLOB_PUBLIC_BASE_URL), dev),
  };
}
