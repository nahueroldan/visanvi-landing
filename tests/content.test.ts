import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const load = (lang: string) =>
  JSON.parse(readFileSync(new URL(`../src/content/site/${lang}.json`, import.meta.url), 'utf8'));

const es = load('es');
const en = load('en');

// Compara la forma (claves y largo de arrays) de dos objetos, no el texto.
function shape(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) {
    return [`${path}[${value.length}]`, ...value.flatMap((v, i) => shape(v, `${path}[${i}]`))];
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => shape(v, `${path}.${k}`));
  }
  return [`${path}:${typeof value}`];
}

function strings(value: unknown, path = '$'): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => strings(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`));
  }
  return [];
}

describe('contenido es/en', () => {
  it('tienen la misma estructura', () => {
    expect(shape(en)).toEqual(shape(es));
  });

  it('la marca está completa; nombre, color y titular coinciden en ambos idiomas', () => {
    for (const data of [es, en]) {
      const b = data.brand;
      expect(b.name.trim().length).toBeGreaterThan(0);
      expect(b.jobTitle.trim().length).toBeGreaterThan(0);
      expect(b.copyrightHolder.trim().length).toBeGreaterThan(0);
      expect(Array.isArray(b.knowsAbout)).toBe(true);
      expect(b.themeColor).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
    for (const k of ['name', 'themeColor', 'copyrightHolder']) expect(en.brand[k], `brand.${k}`).toBe(es.brand[k]);
  });

  it('no dejan placeholders sin completar', () => {
    for (const [lang, data] of [['es', es], ['en', en]] as const) {
      const pending = strings(data).filter(([, s]) => /\{\{|\}\}|lorem ipsum/i.test(s) || /\bTODO\b/.test(s));
      expect(pending, `placeholders en ${lang}.json`).toEqual([]);
    }
  });

  it('los enlaces externos son https', () => {
    for (const data of [es, en]) {
      for (const url of [data.contact.linkedin, data.contact.whatsapp]) {
        expect(url).toMatch(/^https:\/\//);
      }
    }
  });

  it('LinkedIn y WhatsApp coinciden en ambos idiomas', () => {
    expect(en.contact.linkedin).toBe(es.contact.linkedin);
    expect(en.contact.whatsapp).toBe(es.contact.whatsapp);
    expect(es.contact.linkedin).toMatch(/^https:\/\/www\.linkedin\.com\/(in|company)\/[\w-]+\/?$/);
  });

  it('el email es válido y coincide en ambos idiomas', () => {
    expect(es.contact.email).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
    expect(en.contact.email).toBe(es.contact.email);
  });

  it('la tarifa y las horas del presupuesto coinciden en ambos idiomas', () => {
    expect(en.budget.rate).toBe(es.budget.rate);
    expect(en.budget.rows.map((r: { hours: number }) => r.hours)).toEqual(
      es.budget.rows.map((r: { hours: number }) => r.hours),
    );
    expect(es.budget.rate).toBeGreaterThan(0);
  });

  it('las empresas son las mismas en ambos idiomas', () => {
    const names = (d: typeof es) => d.companies.items.map((c: { name: string }) => c.name);
    expect(names(en)).toEqual(names(es));
  });

  it('los enlaces del menu y la navegacion apuntan a secciones existentes', () => {
    const src = readFileSync(new URL('../src/pages/[lang]/index.astro', import.meta.url), 'utf8');
    const ids = new Set([...src.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]));
    const targets = [
      ...[...src.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1]),
      ...[...src.matchAll(/\{ id: '([\w-]+)', label:/g)].map((m) => m[1]),
    ].filter((t) => t !== 'main');
    expect(targets.length).toBeGreaterThanOrEqual(7);
    for (const t of targets) expect(ids.has(t), `no existe id="${t}" en index.astro`).toBe(true);
    // cada clave de nav (menos contact) se usa en el menu o en la navegacion
    for (const key of Object.keys(es.nav)) expect(src, `nav.${key} sin usar`).toContain(`c.nav.${key}`);
  });

  it('el timeline tiene 8 fases completas en ambos idiomas', () => {
    for (const [lang, data] of [['es', es], ['en', en]] as const) {
      expect(data.timeline.items, `items en ${lang}`).toHaveLength(8);
      for (const it of data.timeline.items) {
        for (const k of ['title', 'text', 'deliverable']) {
          expect(typeof it[k] === 'string' && it[k].trim().length > 0, `${lang}.timeline.${k}`).toBe(true);
        }
      }
    }
    expect('steps' in es || 'steps' in en).toBe(false);
  });
  it('los logos de empresas existen en public/ y coinciden en es y en', () => {
    const logos = (d: typeof es) => d.companies.items.map((i: { name: string; logo?: string }) => [i.name, i.logo ?? null]);
    expect(logos(en)).toEqual(logos(es));
    // companies.items puede estar vacío (landings nuevas): en ese caso no se exige ningún logo
    const withLogo = es.companies.items.filter((i: { logo?: string }) => i.logo);
    for (const i of withLogo) {
      expect(i.logo.startsWith('/logos/'), i.logo).toBe(true);
      expect(existsSync(new URL(`../public${i.logo}`, import.meta.url)), `falta public${i.logo}`).toBe(true);
    }
  });
});
