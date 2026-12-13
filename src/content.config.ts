import { defineCollection } from 'astro:content';
import { file, glob } from 'astro/loaders';
import { eventSchema, galleryItemSchema, siteSchema } from './lib/schemas';

// Textos del sitio (solo español): src/content/site/es.json
const site = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/site' }),
  schema: siteSchema,
});

// Talleres y ferias: array en src/content/data/events.json (formato en docs/contenido.md)
const events = defineCollection({
  loader: file('src/content/data/events.json'),
  schema: eventSchema,
});

// Fotos y videos de la galería: array en src/content/data/gallery.json
const gallery = defineCollection({
  loader: file('src/content/data/gallery.json'),
  schema: galleryItemSchema,
});

export const collections = { site, events, gallery };
