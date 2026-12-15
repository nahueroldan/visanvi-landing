// Ayuda por WhatsApp del panel: el número viene de ADMIN_HELP_WHATSAPP (variable del servidor, solo dígitos).
// Sin la variable el panel muestra un texto en su lugar. Sin imports de Astro (se prueba con Vitest).
import type { Env } from './auth';
import { waLink } from './whatsapp';

export const HELP_BUTTON = '¿Necesitás ayuda? Escribinos por WhatsApp';
export const HELP_DIALOG_WHATSAPP = 'Escribinos por WhatsApp';
export const HELP_FALLBACK = 'Si necesitás ayuda, avisale a quien te armó la página.';
export const helpMessage = (screen: string): string => `Hola, necesito ayuda con el panel. Estoy en: ${screen}`;

/** Solo dígitos, entre 8 y 15 (largo máximo de un número internacional). Cualquier otra cosa cuenta como "sin ayuda". */
export function helpPhone(env: Env): string | null {
  const digits = (env.ADMIN_HELP_WHATSAPP ?? '').replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** Enlace de wa.me con el mensaje precargado, o null si la variable no está definida. */
export function helpLink(env: Env, screen: string): string | null {
  const phone = helpPhone(env);
  return phone ? waLink(phone, helpMessage(screen)) : null;
}

/** Enlace de wa.me con un mensaje propio (por ejemplo el del video del iPhone), o null si no hay número. */
export function helpLinkWith(env: Env, message: string): string | null {
  const phone = helpPhone(env);
  return phone ? waLink(phone, message) : null;
}

/** Para las páginas de error, que no tienen layout: HTML ya escapado del bloque de ayuda. */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export function helpHtml(env: Env, screen: string): string {
  const href = helpLink(env, screen);
  return href
    ? `<p><a class="help" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(HELP_BUTTON)} (se abre en otra ventana)">${esc(HELP_BUTTON)}</a></p>`
    : `<p>${esc(HELP_FALLBACK)}</p>`;
}

/** "Te quedan 40 letras" / "Se pasó por 20 letras. Sacá un poco y listo". */
export function lettersLeft(len: number, max: number): string {
  const left = max - len;
  const n = (k: number) => `${k} ${k === 1 ? 'letra' : 'letras'}`;
  if (left < 0) return `Se pasó por ${n(-left)}. Sacá un poco y listo.`;
  if (left === 0) return 'Llegaste al máximo de letras.';
  return `Te quedan ${n(left)}.`;
}
