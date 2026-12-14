// Esquemas Zod del contenido. Los usan content.config.ts (build) y los tests (Vitest).
import { z } from 'astro/zod';

const httpsUrl = z.url().refine((u) => u.startsWith('https://'), 'Debe ser https');
const text = z.string().min(1);
// Ruta absoluta dentro de public/ (empieza con una sola /) o URL https
const assetPath = z.string().refine((s) => /^\/(?!\/)/.test(s) || s.startsWith('https://'), 'Debe empezar con / o https://');
const uniqueIds = (items: { id: string }[]) => new Set(items.map((i) => i.id)).size === items.length;
const item = z.object({ title: text, text });

// Descarta fechas que JS normaliza en silencio (por ejemplo 2026-02-31)
const isRealDate = (d: string) => {
  const t = Date.parse(`${d}T12:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(d);
};

export const EVENT_TYPES = ['taller', 'feria'] as const;
export const GALLERY_CATEGORIES = ['taller', 'macetas', 'kokedamas', 'ferias'] as const;

// Evento (taller o feria). Los eventos pasados no se muestran: se filtran por `date` al construir.
export const eventSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, 'id en minúsculas, números y guiones'),
  type: z.enum(EVENT_TYPES),
  title: text,
  subtitle: z.string().optional(),
  // YYYY-MM-DD (día del evento, hora de Argentina)
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD').refine(isRealDate, 'Fecha inválida'),
  // HH:MM en 24 hs
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Formato HH:MM'),
  place: text,
  description: z.string().optional(),
  // Texto del botón; si falta se usa el de site.events.cta[type]
  cta: z.string().optional(),
  // Mensaje de WhatsApp; si falta se arma con site.whatsapp.messages.event
  whatsappMessage: z.string().optional(),
  // true: dato de ejemplo, hay que reemplazarlo por uno real
  mock: z.boolean().default(false),
});

// Ítem de galería: foto o video. En video, `poster` es obligatorio (imagen que se ve antes de reproducir).
const galleryItemBase = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, 'id en minúsculas, números y guiones'),
  type: z.enum(['image', 'video']),
  category: z.enum(GALLERY_CATEGORIES),
  // Ruta en public/ (empieza con /) o URL https
  src: assetPath,
  // Miniatura de la grilla (la imagen grande queda para el lightbox); si falta se usa `src` (o `poster` en video)
  thumb: assetPath.optional(),
  poster: assetPath.optional(),
  // Dimensiones de la imagen (o del video): reservan el espacio y evitan saltos de diseño
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  alt: text,
  caption: z.string().optional(),
  // Posición en la grilla (menor primero); a igual orden, por id
  order: z.number().default(0),
  mock: z.boolean().default(false),
});
const videoNeedsPoster = (g: { type: string; poster?: string }) => g.type !== 'video' || !!g.poster;
export const galleryItemSchema = galleryItemBase.refine(videoNeedsPoster, { message: 'Un video necesita poster', path: ['poster'] });

export const eventsFileSchema = z.array(eventSchema).refine(uniqueIds, 'Hay ids repetidos en events.json');
export const galleryFileSchema = z.array(galleryItemSchema).refine(uniqueIds, 'Hay ids repetidos en gallery.json');

// Textos de arranque de WhatsApp, uno por ubicación del sitio. Son distintos entre sí para poder medir por origen
// (docs/medicion.md) y cortos (WhatsApp los muestra enteros en la vista previa).
export const WHATSAPP_MESSAGE_MAX = 140;
export const WHATSAPP_MESSAGE_KEYS = [
  'header', 'hero', 'macetas', 'kokedamas', 'arreglos', 'souvenirs', 'order', 'contact', 'event', 'waitlistHero', 'waitlistEvents',
] as const;
export const whatsappMessagesSchema = z
  .object(Object.fromEntries(WHATSAPP_MESSAGE_KEYS.map((k) => [k, text.max(WHATSAPP_MESSAGE_MAX, `Máximo ${WHATSAPP_MESSAGE_MAX} caracteres`)])) as Record<(typeof WHATSAPP_MESSAGE_KEYS)[number], z.ZodString>)
  .refine((m) => new Set(Object.values(m)).size === Object.keys(m).length, 'Cada ubicación necesita un texto de arranque distinto');

export const PRODUCT_LINES = ['macetas', 'kokedamas', 'arreglos', 'souvenirs'] as const;

const whatsappNumber = z.object({
  label: text,
  // Solo dígitos con código de país: 5491167992494
  phone: z.string().regex(/^\d{10,15}$/, 'Solo dígitos, con código de país'),
  display: text,
});

export const siteSchema = z.object({
  brand: z.object({
    name: text,
    tagline: text,
    location: text,
    knowsAbout: z.array(text),
    themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    copyrightHolder: text,
  }),
  meta: z.object({ title: text, description: text, ogAlt: text }),
  a11y: z.object({ skip: text, nav: text, menu: text, home: text, external: text }),
  nav: z.object({ what: text, events: text, gallery: text, clients: text, order: text, faq: text, contact: text }),
  hero: z.object({
    eyebrow: text,
    title: text,
    // Fragmento de `title` que lleva la pincelada verde detrás
    highlight: text,
    subtitle: text,
    cta: text,
    secondaryCta: text,
    // Sin próximo evento: aviso y botón que reemplazan a la tarjeta del destacado
    waitlistText: text,
    waitlistCta: text,
    note: text,
    // Etiqueta del destacado según el tipo de evento
    nextLabel: z.object({ taller: text, feria: text }),
    logoAlt: text,
  }).refine((h) => h.title.includes(h.highlight), { message: 'hero.highlight debe estar dentro de hero.title', path: ['highlight'] }),
  what: z.object({
    eyebrow: text,
    heading: text,
    intro: text,
    // Botón por línea: "Consultar por {line}"; `line` (clave de whatsapp.messages) y `lineName` (cómo se nombra en el botón)
    consult: text,
    items: z.array(item.extend({ icon: text, note: z.string().optional(), line: z.enum(PRODUCT_LINES), lineName: text })),
  }),
  events: z.object({
    eyebrow: text,
    heading: text,
    intro: text,
    empty: text,
    cta: z.object({ taller: text, feria: text }),
    // Agenda sin eventos vigentes: botón para pedir aviso
    waitlistCta: text,
    typeLabels: z.object({ taller: text, feria: text }),
    labels: z.object({ date: text, time: text, place: text, hoursSuffix: text }),
    mockBadge: text,
    mockNote: text,
  }),
  gallery: z.object({
    eyebrow: text,
    heading: text,
    intro: text,
    mockNote: text,
    // Sin ítems públicos: estado vacío con enlace a Instagram
    empty: text,
    emptyCta: text,
    filterLabel: text,
    categories: z.object({ all: text, taller: text, macetas: text, kokedamas: text, ferias: text }),
    open: text,
    close: text,
    prev: text,
    next: text,
    video: text,
    videoMock: text,
    mockBadge: text,
    dialogLabel: text,
  }),
  clients: z.object({
    eyebrow: text,
    heading: text,
    intro: text,
    mockNote: text,
    mockBadge: text,
    items: z.array(z.object({ quote: text, name: text, detail: text, mock: z.boolean().default(false) })),
  }),
  order: z.object({
    eyebrow: text,
    heading: text,
    intro: text,
    steps: z.array(item.extend({ icon: text })),
    cta: text,
  }),
  // Textos de arranque de WhatsApp por ubicación; `event` lleva los placeholders {title} y {date}
  whatsapp: z.object({ messages: whatsappMessagesSchema }),
  faq: z.object({ eyebrow: text, heading: text, items: z.array(z.object({ q: text, a: text })) }),
  contact: z.object({
    eyebrow: text,
    heading: text,
    text,
    whatsappLabel: text,
    whatsapp: z.array(whatsappNumber).min(1),
    instagram: z.object({ handle: text, url: httpsUrl, label: text }),
    note: text,
  }),
  privacy: z.object({ title: text, description: text, updated: text, back: text, sections: z.array(item) }),
  footer: z.object({ rights: text, privacy: text, admin: text, madeWith: text }),
  notFound: z.object({ title: text, text, home: text }),
});

// ---------------------------------------------------------------------------
// Base de datos (panel admin, etapa 2): filas de `events` y `media`.
// Se derivan de los esquemas de arriba para no duplicar reglas.
// ---------------------------------------------------------------------------

export const CONTENT_STATUSES = ['draft', 'published', 'deleted'] as const;
const status = z.enum(CONTENT_STATUSES);
const hhmm = eventSchema.shape.time;

// Texto de alt obligatorio: 5 a 200 caracteres (sin contar espacios de los extremos)
export const altEsSchema = z.string().trim().min(5, 'alt_es: mínimo 5 caracteres').max(200, 'alt_es: máximo 200 caracteres');

// Evento en la base: `time` pasa a `start_time`, se agrega `end_time` y el link de reserva (solo https).
export const dbEventSchema = eventSchema.omit({ time: true, mock: true, whatsappMessage: true }).extend({
  // La base guarda NULL donde el JSON omite el campo
  subtitle: z.string().nullish(),
  description: z.string().nullish(),
  cta: z.string().nullish(),
  whatsapp_message: z.string().nullish(),
  start_time: hhmm,
  end_time: hhmm.nullish(),
  reserve_url: httpsUrl.nullish(),
  status,
});

// Media en la base: `alt` pasa a `alt_es` (obligatorio), las URLs son solo https y se guardan las dimensiones.
export const dbMediaSchema = galleryItemBase
  .omit({ alt: true, mock: true, src: true, poster: true, thumb: true })
  .extend({
    src: httpsUrl,
    thumb_src: httpsUrl.nullish(),
    poster: httpsUrl.nullish(),
    alt_es: altEsSchema,
    caption: z.string().nullish(),
    width: z.number().int().positive().nullish(),
    height: z.number().int().positive().nullish(),
    status,
  })
  .refine((m) => videoNeedsPoster({ type: m.type, poster: m.poster ?? undefined }), { message: 'Un video necesita poster', path: ['poster'] });

export type DbEvent = z.infer<typeof dbEventSchema>;
export type DbMedia = z.infer<typeof dbMediaSchema>;

export type SiteData = z.infer<typeof siteSchema>;
export type EventData = z.infer<typeof eventSchema>;
export type GalleryItemData = z.infer<typeof galleryItemSchema>;
