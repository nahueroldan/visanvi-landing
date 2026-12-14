import { defineCollection } from 'astro:content';
import { file, glob } from 'astro/loaders';
import type { Loader } from 'astro/loaders';
import { fetchPublishedEvents, fetchPublishedGallery } from './lib/content-source';
import { siteWithTexts } from './lib/site-loader';
import { eventSchema, galleryItemSchema, siteSchema } from './lib/schemas';

// Con DATABASE_URL_RO lee de las vistas públicas de Postgres (panel admin, docs/admin-design.md);
// sin ella usa el JSON como fixtures. Con VERCEL_ENV=production y sin base, falla el build.
const env = () => ({ ...import.meta.env, ...process.env }) as Record<string, string | undefined>;
function dbOrFile(name: string, path: string, fetchRows: typeof fetchPublishedEvents | typeof fetchPublishedGallery): Loader {
  const fixtures = file(path);
  return {
    name,
    async load(ctx) {
      const items = await fetchRows({ env: env(), warn: (m) => ctx.logger.warn(m) });
      if (!items) return fixtures.load(ctx);
      ctx.store.clear();
      for (const item of items) {
        const data = await ctx.parseData({ id: item.id, data: item });
        ctx.store.set({ id: item.id, data });
      }
    },
  };
}

// Textos del sitio (solo español): src/content/site/es.json. Con base configurada se le superponen los textos
// publicados desde el panel (/admin/textos); ver src/lib/site-loader.ts.
const site = defineCollection({
  loader: siteWithTexts(glob({ pattern: '*.json', base: './src/content/site' }), env),
  schema: siteSchema,
});

// Talleres y ferias: array en src/content/data/events.json (formato en docs/contenido.md)
const events = defineCollection({
  loader: dbOrFile('events-db-or-file', 'src/content/data/events.json', fetchPublishedEvents),
  schema: eventSchema,
});

// Fotos y videos de la galería: array en src/content/data/gallery.json
const gallery = defineCollection({
  loader: dbOrFile('gallery-db-or-file', 'src/content/data/gallery.json', fetchPublishedGallery),
  schema: galleryItemSchema,
});

export const collections = { site, events, gallery };
