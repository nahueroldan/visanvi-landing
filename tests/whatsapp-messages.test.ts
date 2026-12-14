import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PRODUCT_LINES, WHATSAPP_MESSAGE_KEYS, WHATSAPP_MESSAGE_MAX, eventSchema, siteSchema, whatsappMessagesSchema } from '../src/lib/schemas';
import { formatEventDate } from '../src/lib/events';
import { fillTemplate, waLink } from '../src/lib/whatsapp';

const json = (p: string) => JSON.parse(readFileSync(new URL(`../src/content/${p}`, import.meta.url), 'utf8'));
const site = siteSchema.parse(json('site/es.json'));
const messages = site.whatsapp.messages;
const events = (json('data/events.json') as unknown[]).map((e) => eventSchema.parse(e));
const phone = site.contact.whatsapp[0].phone;

// Los textos que llegan a WhatsApp: el del evento se arma con cada evento real del repo
const sent = [
  ...Object.entries(messages).filter(([k]) => k !== 'event'),
  ...events.map((e) => [`event:${e.id}`, fillTemplate(messages.event, { title: e.title, date: formatEventDate(e.date) })] as [string, string]),
];

describe('textos de arranque de WhatsApp (whatsapp.messages)', () => {
  it('hay uno por cada ubicación', () => {
    expect(Object.keys(messages).sort()).toEqual([...WHATSAPP_MESSAGE_KEYS].sort());
  });

  it('son todos distintos entre sí, también ya armados con cada evento', () => {
    const all = sent.map(([, m]) => m);
    expect(new Set(all).size).toBe(all.length);
    expect(new Set(Object.values(messages)).size).toBe(Object.keys(messages).length);
  });

  it(`ninguno supera ${WHATSAPP_MESSAGE_MAX} caracteres`, () => {
    for (const [key, m] of Object.entries(messages)) expect(m.length, key).toBeLessThanOrEqual(WHATSAPP_MESSAGE_MAX);
    for (const [key, m] of sent) expect(m.length, key).toBeLessThanOrEqual(WHATSAPP_MESSAGE_MAX);
  });

  it('el link generado los codifica bien y se decodifica al texto original', () => {
    for (const [key, m] of sent) {
      const url = waLink(phone, m);
      expect(url.startsWith(`https://wa.me/${phone}?text=`), key).toBe(true);
      expect(url, key).not.toMatch(/[\s"&¡♡]/);
      expect(decodeURIComponent(url.split('?text=')[1]), key).toBe(m);
    }
  });

  it('cada línea de producto tiene su texto y el botón no repite línea', () => {
    expect(PRODUCT_LINES.every((l) => l in messages)).toBe(true);
    expect(site.what.items.map((i) => i.line).sort()).toEqual([...PRODUCT_LINES].sort());
    expect(site.what.consult).toContain('{line}');
  });

  it('el texto del evento lleva el título y la fecha', () => {
    expect(messages.event).toContain('{title}');
    expect(messages.event).toContain('{date}');
  });

  it('el esquema rechaza repetidos, vacíos y textos demasiado largos', () => {
    const base = { ...messages };
    expect(whatsappMessagesSchema.safeParse(base).success).toBe(true);
    expect(whatsappMessagesSchema.safeParse({ ...base, hero: base.header }).success).toBe(false);
    expect(whatsappMessagesSchema.safeParse({ ...base, hero: '' }).success).toBe(false);
    expect(whatsappMessagesSchema.safeParse({ ...base, hero: 'x'.repeat(WHATSAPP_MESSAGE_MAX + 1) }).success).toBe(false);
    const { header: _omit, ...missing } = base;
    expect(whatsappMessagesSchema.safeParse(missing).success).toBe(false);
  });
});
