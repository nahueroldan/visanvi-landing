// Esquemas Zod del contenido. Los usan content.config.ts (build) y los tests (Vitest).
import { z } from 'astro/zod';

const httpsUrl = z.url().refine((u) => u.startsWith('https://'), 'Debe ser https');
const text = z.string().min(1);
// Ruta absoluta dentro de public/ (empieza con una sola /) o URL https
const assetPath = z.string().refine((s) => /^\/(?!\/)/.test(s) || s.startsWith('https://'), 'Debe empezar con / o https://');
const uniqueIds = (items: { id: string }[]) => new Set(items.map((i) => i.id)).size === items.length;
const item = z.object({ title: text, text });

export const EVENT_TYPES = ['taller', 'feria'] as const;
export const GALLERY_CATEGORIES = ['taller', 'macetas', 'kokedamas', 'ferias'] as const;

// Evento (taller o feria). Los eventos pasados no se muestran: se filtran por `date` al construir.
export const eventSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, 'id en minúsculas, números y guiones'),
  type: z.enum(EVENT_TYPES),
  title: text,
  subtitle: z.string().optional(),
  // YYYY-MM-DD (día del evento, hora de Argentina)
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD').refine((d) => !Number.isNaN(Date.parse(`${d}T12:00:00Z`)), 'Fecha inválida'),
  // HH:MM en 24 hs
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Formato HH:MM'),
  place: text,
  description: z.string().optional(),
  // Texto del botón; si falta se usa el de site.events.cta[type]
  cta: z.string().optional(),
  // Mensaje de WhatsApp; si falta se arma con site.events.reserveMessage
  whatsappMessage: z.string().optional(),
  // true: dato de ejemplo, hay que reemplazarlo por uno real
  mock: z.boolean().default(false),
});

// Ítem de galería: foto o video. En video, `poster` es obligatorio (imagen que se ve antes de reproducir).
export const galleryItemSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/, 'id en minúsculas, números y guiones'),
    type: z.enum(['image', 'video']),
    category: z.enum(GALLERY_CATEGORIES),
    // Ruta en public/ (empieza con /) o URL https
    src: assetPath,
    poster: assetPath.optional(),
    alt: text,
    caption: z.string().optional(),
    // Posición en la grilla (menor primero); a igual orden, por id
    order: z.number().default(0),
    mock: z.boolean().default(false),
  })
  .refine((g) => g.type !== 'video' || !!g.poster, { message: 'Un video necesita poster', path: ['poster'] });

export const eventsFileSchema = z.array(eventSchema).refine(uniqueIds, 'Hay ids repetidos en events.json');
export const galleryFileSchema = z.array(galleryItemSchema).refine(uniqueIds, 'Hay ids repetidos en gallery.json');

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
    ctaMessage: text,
    secondaryCta: text,
    note: text,
    // Etiqueta del destacado según el tipo de evento
    nextLabel: z.object({ taller: text, feria: text }),
    logoAlt: text,
  }).refine((h) => h.title.includes(h.highlight), { message: 'hero.highlight debe estar dentro de hero.title', path: ['highlight'] }),
  what: z.object({
    eyebrow: text,
    heading: text,
    intro: text,
    items: z.array(item.extend({ icon: text, note: z.string().optional() })),
  }),
  events: z.object({
    eyebrow: text,
    heading: text,
    intro: text,
    empty: text,
    cta: z.object({ taller: text, feria: text }),
    // Placeholders: {title} y {date}
    reserveMessage: text,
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
    ctaMessage: text,
  }),
  faq: z.object({ eyebrow: text, heading: text, items: z.array(z.object({ q: text, a: text })) }),
  contact: z.object({
    eyebrow: text,
    heading: text,
    text,
    whatsappLabel: text,
    whatsapp: z.array(whatsappNumber).min(1),
    message: text,
    instagram: z.object({ handle: text, url: httpsUrl, label: text }),
    note: text,
  }),
  privacy: z.object({ title: text, description: text, updated: text, back: text, sections: z.array(item) }),
  footer: z.object({ rights: text, privacy: text, madeWith: text }),
  notFound: z.object({ title: text, text, home: text }),
});

export type SiteData = z.infer<typeof siteSchema>;
export type EventData = z.infer<typeof eventSchema>;
export type GalleryItemData = z.infer<typeof galleryItemSchema>;
