import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { capitalize, formatEventDate, isUpcoming, todayAR, upcomingEvents } from '../src/lib/events';
import { eventSchema, eventsFileSchema, galleryFileSchema, galleryItemSchema } from '../src/lib/schemas';

const json = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const events = json('src/content/data/events.json');
const gallery = json('src/content/data/gallery.json');

const ev = (over: Record<string, unknown> = {}) => ({ id: 'x', type: 'taller', title: 'T', date: '2026-12-19', time: '18:30', place: 'P', ...over });
const img = (over: Record<string, unknown> = {}) => ({ id: 'g', type: 'image', category: 'macetas', src: '/mock/a.svg', alt: 'a', ...over });

// Contra los JSON reales solo se valida forma, archivos e ids únicos: el contenido puede cambiar sin romper el CI.
describe('datos reales', () => {
  it('events.json cumple el esquema y tiene ids únicos', () => {
    expect(eventsFileSchema.safeParse(events).success).toBe(true);
  });

  it('gallery.json cumple el esquema, tiene ids únicos y sus archivos existen', () => {
    expect(galleryFileSchema.safeParse(gallery).success).toBe(true);
    for (const g of gallery) {
      // En un video de ejemplo (mock) el archivo de video puede no existir; el poster sí
      const files: string[] = g.type === 'video' ? [g.poster, ...(g.mock ? [] : [g.src])] : [g.src];
      for (const f of files) {
        if (f.startsWith('https://')) continue;
        expect(existsSync(new URL(`../public${f}`, import.meta.url)), `falta public${f}`).toBe(true);
      }
    }
  });
});

describe('esquema de eventos', () => {
  it('acepta un evento completo y mock vale false por defecto', () => {
    expect(eventSchema.parse(ev()).mock).toBe(false);
    expect(eventSchema.safeParse(ev({ type: 'feria', mock: true, subtitle: 's', description: 'd', cta: 'c' })).success).toBe(true);
  });

  it('rechaza fecha, hora, tipo e id inválidos', () => {
    expect(eventSchema.safeParse(ev({ date: '19/12/2026' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ date: '2026-13-45' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ time: '25:00' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ type: 'recital' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ id: 'Con Espacios' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ title: '' })).success).toBe(false);
  });

  it('rechaza ids repetidos', () => {
    expect(eventsFileSchema.safeParse([ev({ id: 'a' }), ev({ id: 'b' })]).success).toBe(true);
    expect(eventsFileSchema.safeParse([ev({ id: 'a' }), ev({ id: 'a' })]).success).toBe(false);
  });
});

describe('esquema de galería', () => {
  it('un video exige poster', () => {
    expect(galleryItemSchema.safeParse(img({ type: 'video', src: '/mock/v.mp4' })).success).toBe(false);
    expect(galleryItemSchema.safeParse(img({ type: 'video', src: '/mock/v.mp4', poster: '/mock/v.svg' })).success).toBe(true);
  });

  it('rechaza categoría desconocida, tipo inválido y alt vacío', () => {
    expect(galleryItemSchema.safeParse(img({ category: 'otros' })).success).toBe(false);
    expect(galleryItemSchema.safeParse(img({ type: 'gif' })).success).toBe(false);
    expect(galleryItemSchema.safeParse(img({ alt: '' })).success).toBe(false);
  });

  it('src y poster aceptan solo rutas con / inicial o https://', () => {
    for (const ok of ['/fotos/a.webp', 'https://cdn.example/a.webp']) expect(galleryItemSchema.safeParse(img({ src: ok })).success, ok).toBe(true);
    for (const bad of ['fotos/a.webp', '//evil.example/a.webp', 'http://x.example/a.webp', 'javascript:alert(1)', '../a.webp']) {
      expect(galleryItemSchema.safeParse(img({ src: bad })).success, bad).toBe(false);
    }
    expect(galleryItemSchema.safeParse(img({ type: 'video', src: '/v.mp4', poster: 'p.svg' })).success).toBe(false);
  });

  it('rechaza ids repetidos', () => {
    expect(galleryFileSchema.safeParse([img({ id: 'a' }), img({ id: 'b' })]).success).toBe(true);
    expect(galleryFileSchema.safeParse([img({ id: 'a' }), img({ id: 'a' })]).success).toBe(false);
  });
});

describe('filtrado de eventos pasados', () => {
  const now = new Date('2026-12-19T15:00:00-03:00');
  type E = { id: string; date: string; time: string };

  it('todayAR usa la fecha de Argentina, no la de UTC', () => {
    expect(todayAR(new Date('2026-12-19T22:00:00-03:00'))).toBe('2026-12-19');
    expect(todayAR(new Date('2026-12-20T00:30:00-03:00'))).toBe('2026-12-20');
  });

  it('el evento de hoy sigue vigente y el de ayer no', () => {
    expect(isUpcoming({ date: '2026-12-19' }, now)).toBe(true);
    expect(isUpcoming({ date: '2026-12-18' }, now)).toBe(false);
    expect(isUpcoming({ date: '2027-01-01' }, now)).toBe(true);
  });

  it('quita los pasados y ordena por fecha y hora', () => {
    const list: E[] = [
      { id: 'c', date: '2027-03-20', time: '11:00' },
      { id: 'old', date: '2026-10-16', time: '18:30' },
      { id: 'b', date: '2026-12-19', time: '20:00' },
      { id: 'a', date: '2026-12-19', time: '18:30' },
    ];
    expect(upcomingEvents(list, now).map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(upcomingEvents(list, new Date('2028-01-01T12:00:00Z'))).toEqual([]);
  });

  it('formatea la fecha en español', () => {
    expect(capitalize(formatEventDate('2026-12-19'))).toBe('Sábado 19 de diciembre de 2026');
  });
});
