// Textos del sitio que las dueñas pueden cambiar desde /admin/textos. Es una LISTA BLANCA: lo que no figura acá no se
// edita desde el panel (marca, teléfonos y enlaces, whatsapp.messages que mide el desarrollador, SEO, legales y navegación).
// Módulo puro (sin Astro ni base): lo usan el panel, el loader del build y la vista previa.
import esJson from '../content/site/es.json';
import { siteSchema, type SiteData } from './schemas';

export type TextKind = 'line' | 'paragraph';
export type SectionId = 'portada' | 'que-hacemos' | 'talleres' | 'galeria' | 'clientes' | 'como-encargar' | 'preguntas' | 'contacto';

export interface TextField { key: string; section: SectionId; label: string; help?: string; kind: TextKind; max: number }
export interface Section { id: SectionId; title: string; intro: string; /** id de la sección en la home pública */ anchor: string }

export const SECTIONS: readonly Section[] = [
  { id: 'portada', title: 'Portada', intro: 'Lo primero que se ve al entrar al sitio.', anchor: 'hero-title' },
  { id: 'que-hacemos', title: 'Qué hacemos', intro: 'Las cuatro líneas de trabajo.', anchor: 'hacemos' },
  { id: 'talleres', title: 'Talleres y ferias', intro: 'Los textos de esta parte. Los días y lugares se cargan en Talleres y ferias.', anchor: 'talleres' },
  { id: 'galeria', title: 'Fotos y videos', intro: 'Los textos de esta parte. Las fotos y videos se cargan en Fotos y videos.', anchor: 'galeria' },
  { id: 'clientes', title: 'Clientes', intro: 'El título y los mensajes de quienes ya compraron.', anchor: 'clientes' },
  { id: 'como-encargar', title: 'Cómo encargar', intro: 'Los tres pasos para hacer un pedido.', anchor: 'encargar' },
  { id: 'preguntas', title: 'Preguntas frecuentes', intro: 'Preguntas y respuestas.', anchor: 'faq' },
  { id: 'contacto', title: 'Contacto', intro: 'El título y el texto de cierre.', anchor: 'contacto' },
];
export const SECTION_IDS = SECTIONS.map((s) => s.id) as SectionId[];

/** Partes de la home (las dibuja HomeSections) y cuál corresponde a cada sección del panel. */
export type HomePart = 'hero' | 'hacemos' | 'talleres' | 'galeria' | 'clientes' | 'encargar' | 'faq' | 'contacto';
export const HOME_PART: Record<SectionId, HomePart> = {
  portada: 'hero', 'que-hacemos': 'hacemos', talleres: 'talleres', galeria: 'galeria', clientes: 'clientes', 'como-encargar': 'encargar', preguntas: 'faq', contacto: 'contacto',
};
export const parseSection = (v: unknown): Section | null => SECTIONS.find((s) => s.id === v) ?? null;

const f = (section: SectionId, key: string, label: string, kind: TextKind, max: number, help?: string): TextField => ({ key, section, label, kind, max, help });
const LINES = ['Macetas pintadas a mano', 'Kokedamas', 'Arreglos', 'Souvenirs'];
const STEPS = ['Primer paso', 'Segundo paso', 'Tercer paso'];

export const TEXT_FIELDS: readonly TextField[] = [
  f('portada', 'hero.eyebrow', 'Frase chica sobre el título de la portada', 'line', 60),
  f('portada', 'hero.title', 'Título principal de la portada', 'line', 100, 'Tiene que incluir la palabra en verde que figura abajo.'),
  f('portada', 'hero.highlight', 'Frase destacada del título (lleva la pincelada verde)', 'line', 60, 'Tiene que estar escrita igual dentro del título principal.'),
  f('portada', 'hero.subtitle', 'Texto debajo del título de la portada', 'paragraph', 300),
  f('portada', 'hero.cta', 'Botón principal de la portada (WhatsApp)', 'line', 40),
  f('portada', 'hero.secondaryCta', 'Botón secundario de la portada', 'line', 40),
  f('que-hacemos', 'what.heading', 'Título de "Qué hacemos"', 'line', 80),
  f('que-hacemos', 'what.intro', 'Texto de presentación de "Qué hacemos"', 'paragraph', 300),
  ...LINES.flatMap((name, i) => [
    f('que-hacemos', `what.items.${i}.title`, `${name}: título`, 'line', 60),
    f('que-hacemos', `what.items.${i}.text`, `${name}: texto`, 'paragraph', 200),
  ]),
  f('talleres', 'events.heading', 'Título de talleres y ferias', 'line', 80),
  f('talleres', 'events.intro', 'Texto de presentación de talleres y ferias', 'paragraph', 300),
  f('talleres', 'events.empty', 'Mensaje cuando no hay fechas próximas', 'paragraph', 250),
  f('galeria', 'gallery.heading', 'Título de la galería', 'line', 80),
  f('galeria', 'gallery.intro', 'Texto de presentación de la galería', 'paragraph', 300),
  f('clientes', 'clients.heading', 'Título de "Clientes"', 'line', 100),
  f('clientes', 'clients.intro', 'Texto de presentación de "Clientes"', 'paragraph', 250),
  f('como-encargar', 'order.heading', 'Título de "Cómo encargar"', 'line', 80),
  f('como-encargar', 'order.intro', 'Texto de presentación de "Cómo encargar"', 'paragraph', 300),
  ...STEPS.flatMap((name, i) => [
    f('como-encargar', `order.steps.${i}.title`, `${name}: título`, 'line', 60),
    f('como-encargar', `order.steps.${i}.text`, `${name}: texto`, 'paragraph', 250),
  ]),
  f('como-encargar', 'order.cta', 'Botón de "Cómo encargar" (WhatsApp)', 'line', 40),
  f('preguntas', 'faq.heading', 'Título de las preguntas frecuentes', 'line', 80),
  f('contacto', 'contact.heading', 'Título de "Contacto"', 'line', 60),
  f('contacto', 'contact.text', 'Texto de "Contacto"', 'paragraph', 300),
];

const FIELD_BY_KEY = new Map(TEXT_FIELDS.map((t) => [t.key, t]));
export const getField = (key: unknown): TextField | null => (typeof key === 'string' ? (FIELD_BY_KEY.get(key) ?? null) : null);
export const fieldsOf = (section: SectionId) => TEXT_FIELDS.filter((t) => t.section === section);

// Una pantalla por texto: `/admin/textos/<seccion>/<campo>`. El id de la dirección es la clave sin puntos y en minúsculas
// (`hero.secondaryCta` -> `hero-secondarycta`). La frase destacada no tiene pantalla propia: se cambia junto con el título.
const HIGHLIGHT_KEY = 'hero.highlight';
export const fieldSlug = (field: TextField): string => field.key.replaceAll('.', '-').toLowerCase();
/** Los textos de una sección que tienen su propia pantalla, en orden. */
export const screensOf = (section: SectionId): TextField[] => fieldsOf(section).filter((t) => t.key !== HIGHLIGHT_KEY);
/** Texto de la sección según el id de la dirección (lista blanca: cualquier otra cosa es null). Acepta el de la frase destacada. */
export const parseFieldSlug = (section: SectionId, slug: unknown): TextField | null =>
  typeof slug === 'string' ? (fieldsOf(section).find((t) => fieldSlug(t) === slug) ?? null) : null;
/** La pantalla que edita este texto (la frase destacada se edita en la del título). */
export const screenOf = (field: TextField): TextField => (field.key === HIGHLIGHT_KEY ? (getField('hero.title') as TextField) : field);

/** Un texto del editor en línea de una sección: valor guardado (`base`), valor en pantalla (`value`, el escrito si hubo error) y su versión. */
export interface EditorField { field: TextField; base: string; value: string; rev: number; error?: string; sent: boolean }

/** Ayuda en lenguaje simple y un ejemplo (el texto de siempre, tal cual figura en la página). */
export function textHelp(field: TextField): { help: string; example: string } {
  const base = field.kind === 'line' ? 'Una frase corta, en una sola línea.' : 'Podés escribir una o dos oraciones.';
  const orig = defaultText(field.key);
  const short = [...orig].length > 140 ? `${[...orig].slice(0, 140).join('').trimEnd()}…` : orig;
  return { help: field.help ? `${base} ${field.help}` : base, example: short };
}

// ---------------------------------------------------------------------------
// Listas: testimonios y preguntas frecuentes (ids estables, orden = orden del arreglo)
// ---------------------------------------------------------------------------
export type ListId = 'clients' | 'faq';
export interface ListField { name: string; label: string; kind: TextKind; max: number }
export interface ListSpec { id: ListId; key: string; section: SectionId; fields: readonly ListField[]; maxItems: number; noun: string }
export const LISTS: Record<ListId, ListSpec> = {
  clients: {
    id: 'clients', key: 'clients.items', section: 'clientes', maxItems: 12, noun: 'mensaje',
    fields: [
      { name: 'quote', label: 'Lo que dijo (sin comillas)', kind: 'paragraph', max: 300 },
      { name: 'name', label: 'Nombre', kind: 'line', max: 60 },
      { name: 'detail', label: 'Qué compró o a qué taller fue', kind: 'line', max: 80 },
    ],
  },
  faq: {
    id: 'faq', key: 'faq.items', section: 'preguntas', maxItems: 20, noun: 'pregunta',
    fields: [
      { name: 'q', label: 'Pregunta', kind: 'line', max: 150 },
      { name: 'a', label: 'Respuesta', kind: 'paragraph', max: 800 },
    ],
  },
};
export const parseListId = (v: unknown): ListId | null => (v === 'clients' || v === 'faq' ? v : null);

export interface ListItem { id: string; hidden: boolean; mock: boolean; [field: string]: string | boolean }
export const ITEM_ID_RE = /^[a-z0-9]{2,16}$/;
export const parseItemId = (v: unknown): string | null => (typeof v === 'string' && ITEM_ID_RE.test(v) ? v : null);

// ---------------------------------------------------------------------------
// Validación de texto plano
// ---------------------------------------------------------------------------
// Rechazados: controles C0 (menos \n), DEL, C1, guion blando (U+00AD), marca de letra árabe (U+061C), espacios y marcas de ancho
// cero y de dirección (U+200B-200F, U+2028-202E, U+2060-2064, U+2066-2069, U+FEFF), caracteres de etiqueta (U+E0000-E007F) y
// sustitutos sueltos. Todos permiten disfrazar o esconder texto. El único permitido de ese grupo es el U+200D (unión de cero
// ancho) ENTRE dos emojis (familias, profesiones: 👩‍🌾); suelto, o junto a una letra, se rechaza.
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF\u2066-\u2069\u{E0000}-\u{E007F}]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
const EMOJI_ZWJ = /(?<=\p{Extended_Pictographic}\uFE0F?)\u200D(?=\p{Extended_Pictographic})/gu;
// Algo que parece una etiqueta HTML o un comentario: `<b`, `</p`, `<!--`, `<?`. "a < b" no lo es.
const HTML_LIKE = /<\/?[a-zA-Z!?]/;

export type TextResult = { ok: true; value: string } | { ok: false; error: string };

/** Normaliza (recorta, CRLF a LF) y valida un texto. Nunca devuelve HTML: el sitio igual lo escapa al mostrarlo. */
export function validateText(raw: unknown, kind: TextKind, max: number): TextResult {
  if (typeof raw !== 'string') return { ok: false, error: 'Escribí un texto.' };
  let v = raw.replace(/\r\n?/g, '\n').trim();
  if (kind === 'line') v = v.replace(/\n+/g, ' ');
  else v = v.replace(/\n{3,}/g, '\n\n');
  if (v === '') return { ok: false, error: 'No puede quedar vacío. Si querés el texto de siempre, elegí "Dejar el texto de siempre".' };
  if ([...v].length > max) return { ok: false, error: `Se pasó por ${[...v].length - max} ${[...v].length - max === 1 ? 'letra' : 'letras'}. Sacá un poco y listo.` };
  if (CONTROL.test(v.replace(EMOJI_ZWJ, ''))) return { ok: false, error: 'Hay un símbolo que no se puede usar. Probá copiar el texto sin formato.' };
  if (HTML_LIKE.test(v)) return { ok: false, error: 'Escribí solo texto, sin códigos raros (como <b>).' };
  return { ok: true, value: v };
}

export const validateField = (field: TextField, raw: unknown) => validateText(raw, field.kind, field.max);

/** Valida los campos de un ítem de lista. `errors` por nombre de campo. */
export function validateItemFields(list: ListSpec, raw: Record<string, unknown>): { ok: true; value: Record<string, string> } | { ok: false; errors: Record<string, string>; values: Record<string, string> } {
  const value: Record<string, string> = {};
  const errors: Record<string, string> = {};
  const values: Record<string, string> = {};
  for (const fl of list.fields) {
    values[fl.name] = typeof raw[fl.name] === 'string' ? (raw[fl.name] as string) : '';
    const r = validateText(raw[fl.name], fl.kind, fl.max);
    if (r.ok) value[fl.name] = r.value;
    else errors[fl.name] = r.error;
  }
  return Object.keys(errors).length ? { ok: false, errors, values } : { ok: true, value };
}

// ---------------------------------------------------------------------------
// Valores originales (es.json) y valores efectivos
// ---------------------------------------------------------------------------
export function getPath(obj: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}

export const defaultText = (key: string): string => String(getPath(esJson, key) ?? '');

export function defaultList(id: ListId): ListItem[] {
  const src = getPath(esJson, LISTS[id].key) as Record<string, unknown>[];
  return src.map((it, i) => {
    const item: ListItem = { id: `o${i + 1}`, hidden: false, mock: it.mock === true };
    for (const fl of LISTS[id].fields) item[fl.name] = String(it[fl.name] ?? '');
    return item;
  });
}

/** Fila de site_texts tal como la leen el panel y el build. */
export interface TextRow { key: string; published: unknown; draft: unknown; has_draft: boolean; rev: number }
export type Mode = 'published' | 'draft';

/** Valor efectivo (sin interpretar): el override según el modo, o undefined si rige el original. */
export function override(row: TextRow | undefined, mode: Mode): unknown {
  if (!row) return undefined;
  const v = mode === 'draft' && row.has_draft ? row.draft : row.published;
  return v === null ? undefined : v;
}

export const effectiveText = (key: string, row: TextRow | undefined, mode: Mode): string => {
  const v = override(row, mode);
  return typeof v === 'string' ? v : defaultText(key);
};

export function effectiveList(id: ListId, row: TextRow | undefined, mode: Mode): ListItem[] {
  const v = override(row, mode);
  const parsed = Array.isArray(v) ? v.map((x) => toItem(id, x)).filter((x): x is ListItem => x !== null) : null;
  return parsed ?? defaultList(id);
}

/** Un ítem guardado, validado de nuevo. null si no cumple (se descarta). */
export function toItem(id: ListId, raw: unknown): ListItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!parseItemId(r.id)) return null;
  const fields = validateItemFields(LISTS[id], r);
  if (!fields.ok) return null;
  return { id: r.id as string, hidden: r.hidden === true, mock: r.mock === true, ...fields.value };
}

export type TextStatus = 'original' | 'personalizado' | 'cambiado';
/** Estado de un texto para el panel: sin tocar, ya publicado distinto del original, o con cambios sin publicar. */
export function statusOf(row: TextRow | undefined): TextStatus {
  if (row?.has_draft) return 'cambiado';
  return row && row.published !== null ? 'personalizado' : 'original';
}

// ---------------------------------------------------------------------------
// Overlay sobre es.json (build y vista previa)
// ---------------------------------------------------------------------------
export interface OverlayRow { key: string; value: unknown }
type Warn = (msg: string) => void;

function setPath<T>(obj: T, key: string, value: unknown): T {
  const copy = structuredClone(obj) as Record<string, unknown>;
  const parts = key.split('.');
  let cur: Record<string, unknown> = copy;
  for (const p of parts.slice(0, -1)) cur = cur[p] as Record<string, unknown>;
  cur[parts[parts.length - 1]!] = value;
  return copy as T;
}

/** Valor del override ya validado, listo para escribir en el sitio. null si no es válido. */
function resolveValue(key: string, value: unknown): unknown | null {
  const field = getField(key);
  if (field) {
    const r = validateField(field, value);
    return r.ok ? r.value : null;
  }
  const list = key === LISTS.clients.key ? 'clients' : key === LISTS.faq.key ? 'faq' : null;
  if (!list || !Array.isArray(value)) return null;
  const items = value.map((x) => toItem(list, x));
  if (items.some((x) => x === null)) return null;
  const seen = new Set<string>();
  const visible = (items as ListItem[]).filter((it) => !seen.has(it.id) && seen.add(it.id) && !it.hidden);
  return list === 'clients'
    ? visible.map((it) => ({ quote: it.quote, name: it.name, detail: it.detail, mock: it.mock }))
    : visible.map((it) => ({ q: it.q, a: it.a }));
}

const PAIR = ['hero.title', 'hero.highlight'];

/**
 * Superpone los textos sobre los datos del sitio. Cada valor se valida; si el sitio completo deja de cumplir
 * `siteSchema` se prueba clave por clave y se ignora (con aviso) lo que lo rompe: queda el texto original.
 */
export function applyTextOverrides(site: SiteData, rows: OverlayRow[], warn: Warn = console.warn): SiteData {
  const units = new Map<string, { keys: string[]; values: unknown[] }>();
  for (const row of rows) {
    const known = getField(row.key) || row.key === LISTS.clients.key || row.key === LISTS.faq.key;
    if (!known) { warn(`[textos] clave "${row.key}" no editable, se ignora`); continue; }
    const value = resolveValue(row.key, row.value);
    if (value === null) { warn(`[textos] valor inválido para "${row.key}", se usa el original`); continue; }
    const unit = PAIR.includes(row.key) ? 'pair' : row.key;
    const u = units.get(unit) ?? { keys: [], values: [] };
    u.keys.push(row.key); u.values.push(value);
    units.set(unit, u);
  }
  const apply = (base: SiteData, list: { keys: string[]; values: unknown[] }[]) =>
    list.reduce((acc, u) => u.keys.reduce((a, k, i) => setPath(a, k, u.values[i]), acc), base);
  const all = [...units.values()];
  const full = apply(site, all);
  if (siteSchema.safeParse(full).success) return full;
  let out = site;
  for (const u of all) {
    const next = apply(out, [u]);
    if (siteSchema.safeParse(next).success) out = next;
    else warn(`[textos] "${u.keys.join(', ')}" no cumple el esquema del sitio, se usa el original`);
  }
  return out;
}

/** Todos los valores efectivos (los editables) según el modo, para la vista previa: lo no tocado vuelve al original. */
export function effectiveRows(rows: Iterable<TextRow>, mode: Mode): OverlayRow[] {
  const byKey = new Map([...rows].map((r) => [r.key, r]));
  return [
    ...TEXT_FIELDS.map((t) => ({ key: t.key, value: effectiveText(t.key, byKey.get(t.key), mode) })),
    ...(['clients', 'faq'] as const).map((id) => ({ key: LISTS[id].key, value: effectiveList(id, byKey.get(LISTS[id].key), mode) })),
  ];
}

/** Secciones con textos sin publicar (para marcarlas "Todavía no se ve" en la vista previa). */
export function draftSections(rows: Iterable<TextRow>): SectionId[] {
  const out = new Set<SectionId>();
  for (const r of rows) {
    if (!r.has_draft) continue;
    const s = getField(r.key)?.section ?? (r.key === LISTS.clients.key ? 'clientes' : r.key === LISTS.faq.key ? 'preguntas' : null);
    if (s) out.add(s);
  }
  return [...out];
}
