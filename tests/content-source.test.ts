import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/lib/db';
import { fetchPublishedEvents, fetchPublishedGallery } from '../src/lib/content-source';
import { eventSchema, galleryItemSchema } from '../src/lib/schemas';
import { createTestDb } from './helpers/pglite';

describe('loader sin base', () => {
  it('sin DATABASE_URL_RO devuelve null (el loader usa los JSON de fixtures)', async () => {
    expect(await fetchPublishedEvents({ env: {} })).toBeNull();
    expect(await fetchPublishedGallery({ env: { VERCEL_ENV: 'preview' } })).toBeNull();
  });

  it('con VERCEL_ENV=production y sin base lanza error', async () => {
    await expect(fetchPublishedEvents({ env: { VERCEL_ENV: 'production' } })).rejects.toThrow(/DATABASE_URL_RO/);
    await expect(fetchPublishedGallery({ env: { VERCEL_ENV: 'production' } })).rejects.toThrow(/DATABASE_URL_RO/);
  });
});

describe('loader con base falsa', () => {
  const fake = (rows: Record<string, unknown>[]): Db => ({ query: async () => rows as never });

  it('devuelve eventos publicados con la forma de la colección y descarta filas inválidas', async () => {
    const warn = vi.fn();
    const db = fake([
      { id: 'ok', type: 'taller', title: 'T', subtitle: null, date: '2026-12-19', start_time: '18:30', end_time: null, place: 'P', description: null, cta: null, whatsapp_message: null, reserve_url: null },
      { id: 'mala', type: 'taller', title: 'T', date: '2026-13-45', start_time: '18:30', place: 'P' },
    ]);
    const out = await fetchPublishedEvents({ env: {}, db, warn });
    expect(out).toHaveLength(1);
    expect(out![0]).toMatchObject({ id: 'ok', time: '18:30', mock: false });
    expect(eventSchema.safeParse(out![0]).success).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('mala');
  });

  it('devuelve galería con alt = alt_es y descarta filas con alt corto o http', async () => {
    const warn = vi.fn();
    const base = { type: 'image', category: 'macetas', thumb_src: 'https://b.example/a-thumb.webp', poster: null, caption: null, width: 1600, height: 1000 };
    const db = fake([
      { ...base, id: 'ok', src: 'https://b.example/a.webp', alt_es: 'Maceta pintada', sort_order: 2 },
      { ...base, id: 'sin-alt', src: 'https://b.example/b.webp', alt_es: 'ab', sort_order: 1 },
      { ...base, id: 'http', src: 'http://b.example/c.webp', alt_es: 'Alt válido', sort_order: 3 },
    ]);
    const out = await fetchPublishedGallery({ env: {}, db, warn });
    expect(out).toEqual([{ id: 'ok', type: 'image', category: 'macetas', src: 'https://b.example/a.webp', thumb: 'https://b.example/a-thumb.webp', width: 1600, height: 1000, alt: 'Maceta pintada', order: 2, mock: false }]);
    expect(galleryItemSchema.safeParse(out![0]).success).toBe(true);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('loader contra PGlite (vistas reales)', () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => { t = await createTestDb(); });
  afterAll(async () => { await t.pg.close(); });

  it('solo trae lo publicado, ordenado', async () => {
    await t.db.query(`INSERT INTO events (id, type, title, date, start_time, place, status) VALUES
      ('b', 'feria', 'B', '2027-01-10', '10:00', 'P', 'published'),
      ('a', 'taller', 'A', '2026-12-19', '18:30', 'P', 'published'),
      ('c', 'taller', 'C', '2026-12-20', '18:30', 'P', 'draft')`);
    await t.db.query(`INSERT INTO media (id, type, category, src, poster, alt_es, status, sort_order) VALUES
      ('m2', 'video', 'taller', 'https://b.example/v.mp4', 'https://b.example/p.webp', 'Video del taller', 'published', 2),
      ('m1', 'image', 'macetas', 'https://b.example/a.webp', NULL, 'Maceta pintada', 'published', 1),
      ('m3', 'image', 'macetas', 'https://b.example/c.webp', NULL, 'Maceta borrada', 'deleted', 0)`);
    expect((await fetchPublishedEvents({ env: {}, db: t.db }))!.map((e) => e.id)).toEqual(['a', 'b']);
    const g = (await fetchPublishedGallery({ env: {}, db: t.db }))!;
    expect(g.map((i) => i.id)).toEqual(['m1', 'm2']);
    expect(g[1]).toMatchObject({ type: 'video', poster: 'https://b.example/p.webp', alt: 'Video del taller' });
  });
});
