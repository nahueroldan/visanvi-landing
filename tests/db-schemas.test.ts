import { describe, expect, it } from 'vitest';
import { altEsSchema, dbEventSchema, dbMediaSchema } from '../src/lib/schemas';

const ev = (over: Record<string, unknown> = {}) => ({
  id: 'taller-1', type: 'taller', title: 'Taller', date: '2026-12-19', start_time: '18:30', place: 'Casa', status: 'draft', ...over,
});
const media = (over: Record<string, unknown> = {}) => ({
  id: 'foto-1', type: 'image', category: 'macetas', src: 'https://blob.example/a.webp', alt_es: 'Maceta pintada a mano', status: 'draft', ...over,
});

describe('dbEventSchema', () => {
  it('acepta un evento válido, con end_time y link https', () => {
    expect(dbEventSchema.safeParse(ev()).success).toBe(true);
    expect(dbEventSchema.safeParse(ev({ end_time: '20:00', reserve_url: 'https://reservas.example/x' })).success).toBe(true);
  });
  it('rechaza estado desconocido, fecha inválida y hora inválida', () => {
    expect(dbEventSchema.safeParse(ev({ status: 'archived' })).success).toBe(false);
    expect(dbEventSchema.safeParse(ev({ date: '2026-02-31' })).success).toBe(false);
    expect(dbEventSchema.safeParse(ev({ date: '19/12/2026' })).success).toBe(false);
    expect(dbEventSchema.safeParse(ev({ start_time: '25:00' })).success).toBe(false);
    expect(dbEventSchema.safeParse(ev({ end_time: '9:00' })).success).toBe(false);
  });
  it('rechaza link de reserva que no sea https', () => {
    expect(dbEventSchema.safeParse(ev({ reserve_url: 'http://reservas.example/x' })).success).toBe(false);
    expect(dbEventSchema.safeParse(ev({ reserve_url: 'javascript:alert(1)' })).success).toBe(false);
  });
});

describe('dbMediaSchema', () => {
  it('acepta imagen y video con poster', () => {
    expect(dbMediaSchema.safeParse(media()).success).toBe(true);
    expect(dbMediaSchema.safeParse(media({ type: 'video', poster: 'https://blob.example/p.webp' })).success).toBe(true);
  });
  it('rechaza alt_es vacío, corto, de solo espacios o de más de 200 caracteres', () => {
    for (const alt of ['', 'abc', '      ', 'x'.repeat(201)]) expect(dbMediaSchema.safeParse(media({ alt_es: alt })).success).toBe(false);
    expect(altEsSchema.safeParse('x'.repeat(200)).success).toBe(true);
    expect(altEsSchema.safeParse('12345').success).toBe(true);
  });
  it('rechaza URL http o ruta relativa en src, thumb y poster', () => {
    expect(dbMediaSchema.safeParse(media({ src: 'http://blob.example/a.webp' })).success).toBe(false);
    expect(dbMediaSchema.safeParse(media({ src: '/mock/a.svg' })).success).toBe(false);
    expect(dbMediaSchema.safeParse(media({ thumb_src: 'http://x.example/t.webp' })).success).toBe(false);
  });
  it('rechaza video sin poster y estado inválido', () => {
    expect(dbMediaSchema.safeParse(media({ type: 'video' })).success).toBe(false);
    expect(dbMediaSchema.safeParse(media({ status: 'hidden' })).success).toBe(false);
  });
});
