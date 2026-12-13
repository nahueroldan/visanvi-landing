// `astro:content` necesita el data-store de `.astro/`, que solo existe después de un build o dev.
// Para que `npm test` no dependa de eso (CI con checkout limpio) se reemplaza por una versión mínima que
// lee los mismos JSON y los valida con los mismos esquemas Zod.
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';

vi.mock('astro:content', async () => {
  const { eventSchema, galleryItemSchema, siteSchema } = await import('../src/lib/schemas');
  const read = (p: string) => JSON.parse(readFileSync(new URL(`../src/content/${p}`, import.meta.url), 'utf8')) as unknown;
  const collections: Record<string, () => { id: string; data: unknown }[]> = {
    site: () => [{ id: 'es', data: siteSchema.parse(read('site/es.json')) }],
    events: () => (read('data/events.json') as { id: string }[]).map((e) => ({ id: e.id, data: eventSchema.parse(e) })),
    gallery: () => (read('data/gallery.json') as { id: string }[]).map((g) => ({ id: g.id, data: galleryItemSchema.parse(g) })),
  };
  const getCollection = async (name: string) => collections[name]?.() ?? [];
  const getEntry = async (name: string, id: string) => (await getCollection(name)).find((e) => e.id === id);
  return { getCollection, getEntry, defineCollection: (c: unknown) => c };
});
