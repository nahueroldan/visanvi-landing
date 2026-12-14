import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { eventSchema, galleryItemSchema, siteSchema } from '../src/lib/schemas';
import { hideMocks, isPendingText, visibleFaq, visibleItems } from '../src/lib/visibility';

const json = (p: string) => JSON.parse(readFileSync(new URL(`../src/content/${p}`, import.meta.url), 'utf8'));
const site = siteSchema.parse(json('site/es.json'));
const events = (json('data/events.json') as unknown[]).map((e) => eventSchema.parse(e));
const gallery = (json('data/gallery.json') as unknown[]).map((g) => galleryItemSchema.parse(g));

describe('hideMocks', () => {
  it('oculta en producción y con HIDE_MOCKS=1', () => {
    expect(hideMocks({ VERCEL_ENV: 'production' })).toBe(true);
    expect(hideMocks({ HIDE_MOCKS: '1' })).toBe(true);
    expect(hideMocks({ HIDE_MOCKS: '1', VERCEL_ENV: 'preview' })).toBe(true);
  });

  it('en desarrollo, preview, CI y sin variables se siguen viendo', () => {
    expect(hideMocks({})).toBe(false);
    expect(hideMocks({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(hideMocks({ VERCEL_ENV: 'development' })).toBe(false);
    expect(hideMocks({ HIDE_MOCKS: '0' })).toBe(false);
    expect(hideMocks({ HIDE_MOCKS: '' })).toBe(false);
  });
});

describe('visibleItems', () => {
  const list = [{ id: 'a', mock: true }, { id: 'b', mock: false }, { id: 'c' }];

  it('sin ocultar devuelve todo', () => {
    expect(visibleItems(list, false)).toEqual(list);
  });

  it('ocultando quita solo lo marcado mock y no muta la lista', () => {
    expect(visibleItems(list, true).map((i) => i.id)).toEqual(['b', 'c']);
    expect(list).toHaveLength(3);
  });

  it('una lista vacía queda vacía', () => {
    expect(visibleItems([], true)).toEqual([]);
  });
});

describe('visibleFaq', () => {
  const faq = [{ q: '1', a: '[Editar] pendiente' }, { q: '2', a: 'Respuesta real' }, { q: '3', a: '  [Editar] con espacios' }, { q: '4', a: 'Dice [Editar] en el medio' }];

  it('sin ocultar devuelve todo', () => {
    expect(visibleFaq(faq, false)).toHaveLength(4);
  });

  it('ocultando quita las respuestas que empiezan con [Editar]', () => {
    expect(visibleFaq(faq, true).map((f) => f.q)).toEqual(['2', '4']);
  });

  it('isPendingText solo mira el inicio', () => {
    expect(isPendingText('[Editar] algo')).toBe(true);
    expect(isPendingText('algo [Editar]')).toBe(false);
  });
});

describe('con los datos de ejemplo del repo', () => {
  it('ocultando no queda ningún ejemplo y las secciones sin contenido quedan vacías', () => {
    expect(visibleItems(events, true).every((e) => !e.mock)).toBe(true);
    expect(visibleItems(gallery, true)).toEqual([]);
    expect(visibleItems(site.clients.items, true)).toEqual([]);
    expect(visibleFaq(site.faq.items, true)).toEqual([]);
  });

  it('sin ocultar (desarrollo y CI) se ve todo', () => {
    expect(visibleItems(gallery, false)).toHaveLength(gallery.length);
    expect(visibleItems(site.clients.items, false)).toHaveLength(site.clients.items.length);
    expect(visibleFaq(site.faq.items, false)).toHaveLength(site.faq.items.length);
  });

  it('cuando se cargan datos reales (sin mock ni [Editar]) aparecen aunque se oculten los ejemplos', () => {
    const realGallery = [{ ...gallery[0], mock: false }];
    const realFaq = [{ q: '¿Hacen envíos?', a: 'Sí, a todo el país.' }];
    const realTestimonials = [{ quote: 'Hermosa', name: 'Ana', detail: 'Macetas', mock: false }];
    expect(visibleItems(realGallery, true)).toHaveLength(1);
    expect(visibleFaq(realFaq, true)).toHaveLength(1);
    expect(visibleItems(realTestimonials, true)).toHaveLength(1);
  });
});
