import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { capitalize, formatEventDate, isUpcoming, todayAR, upcomingEvents } from '../src/lib/events';
import { eventSchema, eventsFileSchema, galleryFileSchema, galleryItemSchema } from '../src/lib/schemas';

const json = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
type Ev = { id: string; date: string; time: string };
const events = json('src/content/data/events.json');
const gallery = json('src/content/data/gallery.json');

const ev = (over: Record<string, unknown> = {}) => ({ id: 'x', type: 'taller', title: 'T', date: '2026-12-19', time: '18:30', place: 'P', ...over });
const img = (over: Record<string, unknown> = {}) => ({ id: 'g', type: 'image', category: 'macetas', src: '/mock/a.svg', alt: 'a', ...over });

describe('esquema de eventos', () => {
  it('events.json es válido y tiene el taller real', () => {
    expect(eventsFileSchema.safeParse(events).success).toBe(true);
    const real = events.find((e: { id: string }) => e.id === 'taller-kokedamas-navidad-2026');
    expect(real).toMatchObject({ type: 'taller', date: '2026-12-19', time: '18:30', mock: false });
    expect(real.title).toContain('Taller de Kokedamas');
    expect(real.place).toContain('Carezza Cerámica');
  });

  it('hay al menos una feria de ejemplo marcada como mock', () => {
    const ferias = events.filter((e: { type: string }) => e.type === 'feria');
    expect(ferias.length).toBeGreaterThanOrEqual(1);
    for (const f of ferias) expect(f.mock).toBe(true);
  });

  it('mock vale false si no se indica', () => {
    expect(eventSchema.parse(ev()).mock).toBe(false);
  });

  it('rechaza fecha, hora, tipo e id inválidos', () => {
    expect(eventSchema.safeParse(ev({ date: '19/12/2026' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ date: '2026-13-45' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ time: '25:00' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ type: 'recital' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ id: 'Con Espacios' })).success).toBe(false);
    expect(eventSchema.safeParse(ev({ title: '' })).success).toBe(false);
  });
});

describe('esquema de galería', () => {
  it('gallery.json es válido, con ítems image y video, todos mock y con archivos existentes', () => {
    expect(galleryFileSchema.safeParse(gallery).success).toBe(true);
    const types = new Set(gallery.map((g: { type: string }) => g.type));
    expect(types).toEqual(new Set(['image', 'video']));
    for (const g of gallery) {
      expect(g.mock, g.id).toBe(true);
      // Los videos de ejemplo no tienen archivo: solo el poster debe existir
      const files = g.type === 'video' ? [g.poster] : [g.src];
      for (const f of files) expect(existsSync(new URL(`../public${f}`, import.meta.url)), `falta public${f}`).toBe(true);
    }
    const cats = new Set(gallery.map((g: { category: string }) => g.category));
    expect(cats).toEqual(new Set(['taller', 'macetas', 'kokedamas', 'ferias']));
  });

  it('un video exige poster', () => {
    expect(galleryItemSchema.safeParse(img({ type: 'video', src: '/mock/v.mp4' })).success).toBe(false);
    expect(galleryItemSchema.safeParse(img({ type: 'video', src: '/mock/v.mp4', poster: '/mock/v.svg' })).success).toBe(true);
  });

  it('rechaza categoría desconocida, tipo inválido y alt vacío', () => {
    expect(galleryItemSchema.safeParse(img({ category: 'otros' })).success).toBe(false);
    expect(galleryItemSchema.safeParse(img({ type: 'gif' })).success).toBe(false);
    expect(galleryItemSchema.safeParse(img({ alt: '' })).success).toBe(false);
  });
});

describe('filtrado de eventos pasados', () => {
  const now = new Date('2026-12-19T15:00:00-03:00');

  it('todayAR usa la fecha de Argentina, no la de UTC', () => {
    // 22:00 en Argentina ya es el día siguiente en UTC
    expect(todayAR(new Date('2026-12-19T22:00:00-03:00'))).toBe('2026-12-19');
    expect(todayAR(new Date('2026-12-20T00:30:00-03:00'))).toBe('2026-12-20');
  });

  it('el evento de hoy sigue vigente y el de ayer no', () => {
    expect(isUpcoming({ date: '2026-12-19' }, now)).toBe(true);
    expect(isUpcoming({ date: '2026-12-18' }, now)).toBe(false);
    expect(isUpcoming({ date: '2027-01-01' }, now)).toBe(true);
  });

  it('quita los pasados y ordena por fecha y hora', () => {
    const list = [
      { id: 'c', date: '2027-03-20', time: '11:00' },
      { id: 'old', date: '2026-10-16', time: '18:30' },
      { id: 'b', date: '2026-12-19', time: '20:00' },
      { id: 'a', date: '2026-12-19', time: '18:30' },
    ];
    expect(upcomingEvents(list, now).map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(upcomingEvents(list, new Date('2028-01-01T12:00:00Z'))).toEqual([]);
  });

  it('el JSON real: antes del cierre muestra el taller y después ya no', () => {
    expect(upcomingEvents<Ev>(events, new Date('2026-12-13T12:00:00-03:00')).map((e) => e.id)[0]).toBe('taller-kokedamas-navidad-2026');
    const after = upcomingEvents<Ev>(events, new Date('2026-12-20T12:00:00-03:00')).map((e) => e.id);
    expect(after).not.toContain('taller-kokedamas-navidad-2026');
  });

  it('formatea la fecha en español', () => {
    expect(capitalize(formatEventDate('2026-12-19'))).toBe('Sábado 19 de diciembre de 2026');
  });
});
