// "Volver" con origen. Las pantallas que llevan a la vista previa, a Publicar o a un formulario le pasan `?desde=<origen>`
// para que el "← Volver" regrese al lugar de donde se vino. El valor del parámetro NUNCA es una dirección: solo una clave
// de esta lista blanca, y cada clave tiene su ruta fija. Cualquier otra cosa (vacío, desconocido, %2f, "..", "//",
// esquemas, mayúsculas, claves heredadas de Object) cae en el valor por defecto. Todo se resuelve en el servidor: sin JS.
import { SECTIONS, type SectionId } from './editable-texts';

export interface BackTarget { id: string; href: string; label: string; /** ancla de la vista previa para este origen (sin #) */ anchor?: string }

// Las claves de las secciones de textos son sus ids (`portada`, `contacto`...), salvo dos que chocan con otras pantallas:
// la sección de textos "galeria" (la lista de fotos y videos usa `galeria`) y "talleres" (la lista de talleres usa `eventos`).
const SECTION_KEY: Partial<Record<SectionId, string>> = { galeria: 'textos-galeria' };
export const sectionOrigin = (id: SectionId): string => SECTION_KEY[id] ?? id;

const TEXT_LABEL: Partial<Record<SectionId, string>> = { talleres: 'Textos de Talleres y ferias', galeria: 'Textos de Fotos y videos' };

const TARGETS: Record<string, BackTarget> = {
  inicio: { id: 'inicio', href: '/admin', label: 'Inicio' },
  textos: { id: 'textos', href: '/admin/textos', label: 'Cambiar un texto' },
  eventos: { id: 'eventos', href: '/admin/eventos', label: 'Talleres y ferias', anchor: 'talleres' },
  galeria: { id: 'galeria', href: '/admin/galeria', label: 'Fotos y videos', anchor: 'galeria' },
  publicar: { id: 'publicar', href: '/admin/publicar', label: 'Publicar' },
};
for (const s of SECTIONS) {
  const id = sectionOrigin(s.id);
  TARGETS[id] = { id, href: `/admin/textos/${s.id}`, label: TEXT_LABEL[s.id] ?? s.title, anchor: s.anchor };
}

const parse = (desde: unknown): BackTarget | null => (typeof desde === 'string' && Object.hasOwn(TARGETS, desde) ? TARGETS[desde]! : null);

/** Destino de "← Volver" para un `?desde=`. Lo desconocido cae en `fallback` (por defecto, el Inicio). */
export function backTarget(desde: unknown, fallback = 'inicio'): BackTarget {
  return parse(desde) ?? TARGETS[fallback] ?? TARGETS.inicio!;
}

/** El origen ya validado (o null): para volver a escribirlo en otro enlace. */
export const originOf = (desde: unknown): string | null => parse(desde)?.id ?? null;

/** Agrega `?desde=<origen>` a una ruta del panel (antes del `#`, si hay). Un origen no válido deja la ruta como está. */
export function withFrom(href: string, desde: unknown): string {
  const id = originOf(desde);
  if (!id) return href;
  const hash = href.indexOf('#');
  const path = hash === -1 ? href : href.slice(0, hash);
  const tail = hash === -1 ? '' : href.slice(hash);
  return `${path}${path.includes('?') ? '&' : '?'}desde=${id}${tail}`;
}

/** "Ver cómo queda" desde un origen: la vista previa con el origen y el ancla de esa parte (si la hay). */
export function previewHref(desde: unknown): string {
  const t = parse(desde);
  return `${withFrom('/admin/vista-previa', desde)}${t?.anchor ? `#${t.anchor}` : ''}`;
}
