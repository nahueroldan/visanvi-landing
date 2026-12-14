import { describe, expect, it } from 'vitest';
import {
  applyTextOverrides, defaultList, defaultText, draftSections, effectiveRows, effectiveText, fieldsOf, getField, LISTS, parseItemId, parseSection,
  SECTIONS, TEXT_FIELDS, validateItemFields, validateText, type TextRow,
} from '../src/lib/editable-texts';
import { siteSchema } from '../src/lib/schemas';
import es from '../src/content/site/es.json';

const site = siteSchema.parse(es);
const warns: string[] = [];
const warn = (m: string) => warns.push(m);
const row = (key: string, over: Partial<TextRow> = {}): TextRow => ({ key, published: null, draft: null, has_draft: false, rev: 1, ...over });

describe('lista blanca de textos', () => {
  it('cada clave existe en es.json, tiene etiqueta y su valor original cumple sus propios límites', () => {
    const keys = new Set<string>();
    for (const f of TEXT_FIELDS) {
      expect(keys.has(f.key), `clave repetida ${f.key}`).toBe(false);
      keys.add(f.key);
      expect(f.label.length).toBeGreaterThan(5);
      expect(defaultText(f.key), f.key).not.toBe('');
      expect(validateText(defaultText(f.key), f.kind, f.max).ok, `${f.key} supera su límite`).toBe(true);
      expect(SECTIONS.some((s) => s.id === f.section)).toBe(true);
    }
  });

  it('no incluye marca, teléfonos, enlaces, mensajes de WhatsApp, SEO, legales ni navegación', () => {
    const banned = /^(brand|meta|a11y|nav|privacy|footer|notFound|whatsapp)\b|\.(phone|display|url|handle|message|ctaMessage|icon|line|lineName)$|^contact\.(whatsapp|instagram)/;
    for (const f of TEXT_FIELDS) expect(f.key, f.key).not.toMatch(banned);
    for (const k of ['whatsapp.messages.hero', 'brand.name', 'meta.title', 'privacy.title', 'nav.what', 'contact.whatsapp.0.phone', 'contact.instagram.url', 'hero.__proto__', '', 'hero']) expect(getField(k), k).toBeNull();
    expect(getField(42)).toBeNull();
  });

  it('cada sección tiene campos o una lista, y los originales de las listas son válidos', () => {
    for (const s of SECTIONS) expect(fieldsOf(s.id).length > 0 || Object.values(LISTS).some((l) => l.section === s.id), s.id).toBe(true);
    for (const id of ['clients', 'faq'] as const) {
      const items = defaultList(id);
      expect(items.length).toBeGreaterThan(0);
      for (const it of items) expect(validateItemFields(LISTS[id], it).ok, `${id} ${it.id}`).toBe(true);
    }
  });

  it('secciones e ids de ítems: solo valores conocidos', () => {
    expect(parseSection('portada')?.id).toBe('portada');
    for (const v of ['../x', '%2f', 'PORTADA', 'portada/', '', undefined, 'constructor']) expect(parseSection(v), String(v)).toBeNull();
    expect(parseItemId('o1')).toBe('o1');
    expect(parseItemId('a1b2c3d4e5')).toBe('a1b2c3d4e5');
    for (const v of ['', 'a', 'A1', 'a/b', '..', '%2f', 'a%25b', 'x'.repeat(17), 'a b', undefined, 5]) expect(parseItemId(v), String(v)).toBeNull();
  });
});

describe('validación de texto plano', () => {
  it('recorta, normaliza saltos y respeta línea vs párrafo', () => {
    expect(validateText('  Hola  ', 'line', 20)).toEqual({ ok: true, value: 'Hola' });
    expect(validateText('Una\nlínea\r\nsola', 'line', 40)).toEqual({ ok: true, value: 'Una línea sola' });
    expect(validateText('Uno\r\n\r\n\r\n\r\nDos', 'paragraph', 40)).toEqual({ ok: true, value: 'Uno\n\nDos' });
  });

  it('rechaza vacío y largo excedido (cuenta caracteres, no bytes)', () => {
    expect(validateText('   ', 'line', 10).ok).toBe(false);
    expect(validateText('a'.repeat(11), 'line', 10)).toMatchObject({ ok: false, error: 'Se pasó por 1 letra. Sacá un poco y listo.' });
    expect(validateText('♡'.repeat(10), 'line', 10).ok).toBe(true);
    expect(validateText(undefined, 'line', 10).ok).toBe(false);
    expect(validateText(['x'], 'line', 10).ok).toBe(false);
  });

  it('rechaza caracteres de control, NUL, ancho cero, marcas de dirección, guion blando, etiquetas y sustitutos sueltos', () => {
    const bad = ['0000', '0007', '001b', '007f', '0085', '00ad', '061c', '200b', '200c', '200e', '200f', '2028', '2029', '202a', '202e', '2060', '2064', '2066', '2069', 'feff'];
    for (const c of bad) expect(validateText(`a${String.fromCharCode(parseInt(c, 16))}b`, 'paragraph', 50), c).toMatchObject({ ok: false });
    for (const raw of ['a\tb', 'a\ud800b', `a${String.fromCodePoint(0xe0041)}b`, `a${String.fromCodePoint(0xe007f)}b`]) expect(validateText(raw, 'paragraph', 50), JSON.stringify(raw)).toMatchObject({ ok: false });
    expect(validateText('Emoji ♡ ñ 😀', 'line', 50).ok).toBe(true);
  });

  it('la unión de cero ancho (U+200D) solo se admite entre emojis', () => {
    const zwj = String.fromCharCode(0x200d);
    expect(validateText(`Familia \u{1F469}${zwj}\u{1F33E} lista`.replace(/\\u\{(\w+)\}/g, (_, h) => String.fromCodePoint(parseInt(h, 16))), 'line', 50).ok).toBe(true);
    for (const raw of [`a${zwj}b`, `${zwj}x`, `x${zwj}`, `a${String.fromCodePoint(0x1f469)}${zwj}b`]) expect(validateText(raw, 'line', 50).ok, JSON.stringify(raw)).toBe(false);
  });

  it('el espacio de no separar (U+00A0) es válido', () => {
    expect(validateText(`pintadas a${String.fromCharCode(160)}mano`, 'line', 50).ok).toBe(true);
  });

  it('rechaza etiquetas HTML y comentarios, pero deja pasar símbolos sueltos y "a < b"', () => {
    for (const bad of ['<b>hola</b>', 'x <script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<!-- c -->', '<?php', 'a </p>', '</x>', 'a<b']) {
      expect(validateText(bad, 'paragraph', 100), bad).toMatchObject({ ok: false, error: expect.stringContaining('sin códigos') });
    }
    for (const ok of ['5 < 6 y 7 > 3', 'a < b', 'a < b > c', 'Tom & Jerry', '"comillas" y \'simples\'', 'a<3', '< a href=x>', 'x <  b']) expect(validateText(ok, 'line', 50).ok, ok).toBe(true);
  });

  it('ítems de lista: errores por campo y valores crudos conservados', () => {
    const r = validateItemFields(LISTS.clients, { quote: '', name: '<b>x</b>', detail: 'ok' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual(['name', 'quote']);
      expect(r.values.name).toBe('<b>x</b>');
    }
  });
});

describe('efectivo: original, publicado y borrador', () => {
  it('sin fila rige el original; el borrador solo cuenta en modo draft; un reset pendiente vuelve al original', () => {
    const k = 'hero.title';
    expect(effectiveText(k, undefined, 'draft')).toBe(defaultText(k));
    const r = row(k, { published: 'Publicado', draft: 'Borrador', has_draft: true });
    expect(effectiveText(k, r, 'published')).toBe('Publicado');
    expect(effectiveText(k, r, 'draft')).toBe('Borrador');
    expect(effectiveText(k, row(k, { published: 'Publicado', draft: null, has_draft: true }), 'draft')).toBe(defaultText(k));
    expect(effectiveText(k, row(k, { published: 'Publicado' }), 'draft')).toBe('Publicado');
  });

  it('effectiveRows cubre todas las claves y las secciones con borrador se detectan', () => {
    const rows = effectiveRows([row('hero.title', { draft: 'X', has_draft: true })], 'draft');
    expect(rows.map((r) => r.key)).toEqual([...TEXT_FIELDS.map((t) => t.key), 'clients.items', 'faq.items']);
    expect(draftSections([row('hero.title', { draft: 'X', has_draft: true }), row('faq.items', { draft: [], has_draft: true }), row('what.heading', { published: 'P' })]).sort()).toEqual(['portada', 'preguntas']);
  });
});

describe('overlay sobre es.json', () => {
  it('sin filas devuelve el sitio tal cual', () => {
    expect(applyTextOverrides(site, [], warn)).toEqual(site);
  });

  it('aplica textos sueltos y no modifica el original', () => {
    const out = applyTextOverrides(site, [{ key: 'what.items.1.text', value: 'Nuevo texto' }, { key: 'contact.heading', value: 'Charlemos' }], warn);
    expect(out.what.items[1]!.text).toBe('Nuevo texto');
    expect(out.what.items[1]!.title).toBe(site.what.items[1]!.title);
    expect(out.contact.heading).toBe('Charlemos');
    expect(site.contact.heading).not.toBe('Charlemos');
    expect(siteSchema.safeParse(out).success).toBe(true);
  });

  it('ignora con aviso claves fuera de la lista blanca (no pisan marca ni WhatsApp)', () => {
    warns.length = 0;
    const out = applyTextOverrides(site, [{ key: 'brand.name', value: 'Otra marca' }, { key: 'whatsapp.messages.hero', value: 'hola' }, { key: 'contact.whatsapp.0.phone', value: '1' }], warn);
    expect(out).toEqual(site);
    expect(warns).toHaveLength(3);
  });

  it('ignora valores inválidos (HTML, vacío, largo, tipo) y deja el original', () => {
    warns.length = 0;
    const out = applyTextOverrides(site, [
      { key: 'hero.subtitle', value: '<script>alert(1)</script>' }, { key: 'what.heading', value: '' }, { key: 'events.heading', value: 'x'.repeat(500) },
      { key: 'gallery.heading', value: 42 }, { key: 'contact.text', value: 'Texto bueno' },
    ], warn);
    expect(out.hero.subtitle).toBe(site.hero.subtitle);
    expect(out.what.heading).toBe(site.what.heading);
    expect(out.events.heading).toBe(site.events.heading);
    expect(out.gallery.heading).toBe(site.gallery.heading);
    expect(out.contact.text).toBe('Texto bueno');
    expect(warns).toHaveLength(4);
  });

  it('título y frase destacada: juntos valen; si la frase queda fuera del título se ignora la clave que rompe', () => {
    const ok = applyTextOverrides(site, [{ key: 'hero.title', value: 'Plantas con alma' }, { key: 'hero.highlight', value: 'con alma' }], warn);
    expect([ok.hero.title, ok.hero.highlight]).toEqual(['Plantas con alma', 'con alma']);
    warns.length = 0;
    const bad = applyTextOverrides(site, [{ key: 'hero.title', value: 'Plantas con alma' }], warn);
    expect(bad.hero.title).toBe(site.hero.title);
    expect(warns.join()).toContain('hero.title');
  });

  it('listas: testimonios y FAQ reemplazan los originales, los ocultos no salen y los ejemplos se marcan', () => {
    const items = [
      { id: 'aa', quote: 'Divino', name: 'Ana', detail: 'Maceta', hidden: false, mock: false },
      { id: 'bb', quote: 'Oculto', name: 'Bea', detail: 'X', hidden: true, mock: false },
    ];
    const out = applyTextOverrides(site, [{ key: 'clients.items', value: items }, { key: 'faq.items', value: [{ id: 'q1', q: '¿Hola?', a: 'Sí', hidden: false, mock: false }] }], warn);
    expect(out.clients.items).toEqual([{ quote: 'Divino', name: 'Ana', detail: 'Maceta', mock: false }]);
    expect(out.faq.items).toEqual([{ q: '¿Hola?', a: 'Sí' }]);
    warns.length = 0;
    const bad = applyTextOverrides(site, [{ key: 'clients.items', value: [{ id: '../x', quote: 'a', name: 'b', detail: 'c' }] }, { key: 'faq.items', value: 'no es lista' }], warn);
    expect(bad.clients.items).toEqual(site.clients.items);
    expect(warns).toHaveLength(2);
  });

  it('el HTML de un valor sin validar nunca llega al sitio (llega escapado o no llega)', () => {
    const out = applyTextOverrides(site, [{ key: 'clients.items', value: [{ id: 'aa', quote: '<img src=x onerror=1>', name: 'a', detail: 'b' }] }], () => {});
    expect(JSON.stringify(out)).not.toContain('<img');
  });
});
