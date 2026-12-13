import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import Gallery from '../src/components/Gallery.astro';
import { fetchPublishedGallery } from '../src/lib/content-source';
import { galleryItemSchema, siteSchema, type GalleryItemData } from '../src/lib/schemas';
import { createTestDb } from './helpers/pglite';

const site = siteSchema.parse(JSON.parse(readFileSync(new URL('../src/content/site/es.json', import.meta.url), 'utf8')));
const fixtures = (JSON.parse(readFileSync(new URL('../src/content/data/gallery.json', import.meta.url), 'utf8')) as unknown[]).map((g) => galleryItemSchema.parse(g));
const render = async (items: GalleryItemData[]) => (await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never })).renderToString(Gallery as never, { props: { items, site } });
const imgs = (html: string) => [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);

const photo: GalleryItemData = { id: 'f1', type: 'image', category: 'macetas', src: 'https://s.example/media/img/f1.webp', thumb: 'https://s.example/media/thumb/f1.webp', width: 1600, height: 1000, alt: 'Maceta terracota con flores', order: 1, mock: false };
const video: GalleryItemData = { id: 'v1', type: 'video', category: 'taller', src: 'https://s.example/media/video/v1.mp4', poster: 'https://s.example/media/poster/v1.webp', width: 1280, height: 720, alt: 'Taller en cámara rápida', order: 2, mock: false };

describe('Gallery.astro', () => {
  it('con fixtures (sin dimensiones) conserva width 400 y height 500 y usa src (o poster): el HTML de siempre', async () => {
    const html = await render(fixtures);
    for (const tag of imgs(html).filter((t) => t.includes('loading="lazy"'))) {
      expect(tag).toMatch(/ width="400"/);
      expect(tag).toMatch(/ height="500"/);
      expect(tag).toMatch(/ alt="[^"]+"/);
    }
    expect(html).not.toContain('data-width');
    expect(html).not.toContain('data-height');
  });

  it('la grilla usa la miniatura (o la portada del video) con las dimensiones reales, lazy y alt; el lightbox guarda la imagen grande', async () => {
    const html = await render([photo, video]);
    const [a, b] = imgs(html).filter((t) => t.includes('s.example'));
    expect(a).toContain('src="https://s.example/media/thumb/f1.webp"');
    expect(a).toContain('width="1600"');
    expect(a).toContain('height="1000"');
    expect(a).toContain('loading="lazy"');
    expect(a).toContain('alt="Maceta terracota con flores"');
    expect(b).toContain('src="https://s.example/media/poster/v1.webp"');
    expect(b).toContain('width="1280"');
    expect(html).toContain('data-src="https://s.example/media/img/f1.webp"');
    expect(html).toContain('data-width="1600"');
    expect(html).toContain('data-poster="https://s.example/media/poster/v1.webp"');
  });

  it('no hay <video> en el HTML estático: el lightbox lo crea con controls, preload none, poster y sin autoplay', async () => {
    const html = await render([photo, video]);
    expect(html).not.toMatch(/<video\b/);
    const src = readFileSync(new URL('../src/components/Gallery.astro', import.meta.url), 'utf8');
    expect(src).toContain('v.controls = true');
    expect(src).toContain("v.preload = 'none'");
    expect(src).toContain('v.poster =');
    expect(src).not.toMatch(/autoplay/i);
  });
});

describe('el loader mapea miniatura, dimensiones, portada y alt desde las vistas públicas', () => {
  it('contra PGlite', async () => {
    const t = await createTestDb();
    await t.db.query(`INSERT INTO media (id, type, category, src, thumb_src, poster, alt_es, caption, sort_order, width, height, status) VALUES
      ('foto', 'image', 'macetas', 'https://s.example/media/img/f.webp', 'https://s.example/media/thumb/f.webp', NULL, 'Maceta con flores', 'Una maceta', 2, 1600, 1000, 'published'),
      ('vid', 'video', 'taller', 'https://s.example/media/video/v.mp4', NULL, 'https://s.example/media/poster/v.webp', 'Taller en acción', NULL, 1, 1280, 720, 'published'),
      ('borrador', 'image', 'taller', 'https://s.example/media/img/b.webp', 'https://s.example/media/thumb/b.webp', NULL, 'No se publica', NULL, 0, 800, 600, 'draft')`);
    const out = (await fetchPublishedGallery({ env: {}, db: t.db }))!;
    expect(out.map((o) => o.id)).toEqual(['vid', 'foto']);
    expect(out[0]).toMatchObject({ poster: 'https://s.example/media/poster/v.webp', width: 1280, height: 720, alt: 'Taller en acción' });
    expect(out[1]).toMatchObject({ thumb: 'https://s.example/media/thumb/f.webp', width: 1600, height: 1000, alt: 'Maceta con flores', caption: 'Una maceta' });
    for (const o of out) expect(galleryItemSchema.safeParse(o).success).toBe(true);
    await t.pg.close();
  });
});
