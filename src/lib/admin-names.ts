// Nombre de cada admin para el saludo ("Hola, Ana"). Viene de la variable ADMIN_NAMES (`correo:Nombre,correo2:Nombre2`):
// los datos personales no se guardan en el repositorio. Módulo puro, sin Astro ni base.
import { normalizeEmail } from './auth';

export const NAME_MAX = 40;
// Letras (con acentos), espacios, apóstrofe, punto y guion. Nada de símbolos, números ni etiquetas: lo inválido se ignora.
const NAME_RE = /^\p{L}[\p{L}\p{M} '.-]*$/u;
const EMAIL_RE = /^[^\s@:,]+@[^\s@:,]+$/;

/** Un nombre simple (hasta 40 letras) o null. */
export function cleanName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ');
  return name !== '' && [...name].length <= NAME_MAX && NAME_RE.test(name) ? name : null;
}

/** `email:Nombre,email2:Nombre2` -> mapa email(en minúsculas) -> nombre. Las entradas inválidas se ignoran; si un correo se repite, vale la primera. */
export function parseAdminNames(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const entry of (raw ?? '').split(',')) {
    const at = entry.indexOf(':');
    if (at < 0) continue;
    const email = normalizeEmail(entry.slice(0, at));
    const name = cleanName(entry.slice(at + 1));
    if (EMAIL_RE.test(email) && name !== null && !out.has(email)) out.set(email, name);
  }
  return out;
}

/** Nombre para saludar a ese correo, o undefined si no hay (el saludo queda en "Hola"). */
export const nameFor = (email: string, raw: string | undefined): string | undefined => parseAdminNames(raw).get(normalizeEmail(email));
