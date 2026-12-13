import { describe, expect, it } from 'vitest';
import { fillTemplate, waLink } from '../src/lib/whatsapp';
import { formatEventDate } from '../src/lib/events';

// Datos armados en el test: no dependen de los números ni textos reales del sitio.
describe('links de WhatsApp', () => {
  it('usa solo dígitos del número', () => {
    expect(waLink('+54 9 11 6799-2494')).toBe('https://wa.me/5491167992494');
    expect(waLink('5491130000915')).toBe('https://wa.me/5491130000915');
  });

  it('codifica el mensaje (tildes, signos, espacios y &)', () => {
    const msg = '¡Hola Visanví! Quiero "reservar" & consultar ♡';
    const url = waLink('5491167992494', msg);
    expect(url.startsWith('https://wa.me/5491167992494?text=')).toBe(true);
    expect(url).not.toMatch(/[ "&¡]/);
    expect(decodeURIComponent(url.split('?text=')[1])).toBe(msg);
  });

  it('el mensaje de reserva incluye el título y la fecha del evento', () => {
    const tpl = '¡Hola! Quiero reservar mi cupo para "{title}" del {date}. ♡';
    const msg = fillTemplate(tpl, { title: 'Taller de Kokedamas', date: formatEventDate('2026-12-19') });
    expect(msg).toContain('Taller de Kokedamas');
    expect(msg).toContain('sábado 19 de diciembre de 2026');
    expect(msg).not.toMatch(/\{\w+\}/);
    expect(decodeURIComponent(waLink('5491167992494', msg).split('?text=')[1])).toBe(msg);
  });

  it('fillTemplate deja intacto lo que no conoce', () => {
    expect(fillTemplate('Hola {nombre} {x}', { nombre: 'San' })).toBe('Hola San {x}');
  });
});
