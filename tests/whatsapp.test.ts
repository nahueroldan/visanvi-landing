import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fillTemplate, waLink } from '../src/lib/whatsapp';
import { formatEventDate } from '../src/lib/events';

const es = JSON.parse(readFileSync(new URL('../src/content/site/es.json', import.meta.url), 'utf8'));
const events = JSON.parse(readFileSync(new URL('../src/content/data/events.json', import.meta.url), 'utf8'));

describe('links de WhatsApp', () => {
  it('usa solo dígitos del número', () => {
    expect(waLink('+54 9 11 6799-2494')).toBe('https://wa.me/5491167992494');
  });

  it('codifica el mensaje (tildes, signos, espacios y &)', () => {
    const msg = '¡Hola Visanví! Quiero "reservar" & consultar ♡';
    const url = waLink('5491167992494', msg);
    expect(url.startsWith('https://wa.me/5491167992494?text=')).toBe(true);
    expect(url).not.toMatch(/[ "&¡]/);
    expect(decodeURIComponent(url.split('?text=')[1])).toBe(msg);
  });

  it('los dos números del sitio son los de la marca', () => {
    const [main, second] = es.contact.whatsapp;
    expect(waLink(main.phone)).toBe('https://wa.me/5491167992494');
    expect(waLink(second.phone)).toBe('https://wa.me/5491130000915');
    expect(main.display).toBe('+54 9 11 6799-2494');
    expect(second.display).toBe('+54 9 11 3000-0915');
  });

  it('el mensaje de reserva incluye el título y la fecha del taller', () => {
    const taller = events.find((e: { id: string }) => e.id === 'taller-kokedamas-navidad-2026');
    const msg = fillTemplate(es.events.reserveMessage, { title: taller.title, date: formatEventDate(taller.date) });
    expect(msg).toContain('Taller de Kokedamas');
    expect(msg).toContain('sábado 19 de diciembre de 2026');
    expect(msg).not.toMatch(/\{\w+\}/);
    const url = waLink(es.contact.whatsapp[0].phone, msg);
    expect(decodeURIComponent(url.split('?text=')[1])).toBe(msg);
  });

  it('fillTemplate deja intacto lo que no conoce', () => {
    expect(fillTemplate('Hola {nombre} {x}', { nombre: 'San' })).toBe('Hola San {x}');
  });
});
