import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { siteSchema } from '../src/lib/schemas';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const es = JSON.parse(read('src/content/site/es.json'));

function strings(value: unknown, path = '$'): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => strings(v, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`));
  return [];
}

function walk(dir: string): string[] {
  const root = new URL(`../${dir}/`, import.meta.url).pathname;
  const out: string[] = [];
  const rec = (d: string) => {
    for (const f of readdirSync(d)) {
      const full = join(d, f);
      statSync(full).isDirectory() ? rec(full) : out.push(full);
    }
  };
  rec(root);
  return out;
}

describe('contenido del sitio (solo español)', () => {
  it('es.json cumple el esquema', () => {
    expect(siteSchema.safeParse(es).success).toBe(true);
  });

  it('no queda contenido en inglés', () => {
    expect(existsSync(new URL('../src/content/site/en.json', import.meta.url))).toBe(false);
    expect(existsSync(new URL('../src/pages/[lang]', import.meta.url))).toBe(false);
    const cfg = read('astro.config.mjs');
    expect(cfg).not.toMatch(/locales|hreflang|'en'/);
  });

  it('la marca está completa y el theme-color es la crema', () => {
    expect(es.brand.name).toBe('Visanví Garden');
    expect(es.brand.tagline).toBe('Arte + Naturaleza');
    expect(es.brand.themeColor).toBe('#F6F0DC');
  });

  it('el titular contiene el fragmento resaltado', () => {
    expect(es.hero.title).toContain(es.hero.highlight);
  });

  it('no dejan placeholders ni rastros de la plantilla', () => {
    const banned = /\{\{|\}\}|lorem ipsum|Tu Marca|consultor[ií]a|presupuesto|Nahuel|linkedin|mailto:/i;
    for (const [path, s] of strings(es)) {
      expect(s, path).not.toMatch(banned);
      expect(s, path).not.toMatch(/\bTODO\b/);
    }
    const files = [...walk('src'), ...walk('public').filter((f) => /\.(svg|json|txt)$/.test(f))];
    for (const f of files.filter((f) => /\.(astro|ts|json|css)$/.test(f))) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/Tu Marca|consultor[ií]a|presupuesto|Nahuel|linkedin/i);
    }
  });

  it('"[Editar]" solo aparece en las preguntas frecuentes', () => {
    const marked = strings(es).filter(([, s]) => s.includes('[Editar]'));
    expect(marked.length).toBeGreaterThan(0);
    for (const [path] of marked) expect(path.startsWith('$.faq.items'), path).toBe(true);
  });

  it('no hay email: el contacto es WhatsApp e Instagram', () => {
    expect(JSON.stringify(es)).not.toMatch(/[\w.-]+@[\w-]+\.[a-z]{2,}/i);
    expect('email' in es.contact).toBe(false);
    expect(es.contact.whatsapp).toHaveLength(2);
    expect(es.contact.instagram.url).toBe('https://www.instagram.com/visanvi.garden/');
  });

  it('los enlaces de sección del menú apuntan a ids que existen en la home', () => {
    const src = read('src/pages/es/index.astro');
    const ids = new Set([...src.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]));
    const targets = [
      ...[...src.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1]),
      ...[...src.matchAll(/\{ id: '([\w-]+)', label:/g)].map((m) => m[1]),
    ].filter((t) => t !== 'main');
    expect(targets.length).toBeGreaterThanOrEqual(7);
    for (const t of targets) expect(ids.has(t), `no existe id="${t}"`).toBe(true);
    for (const key of Object.keys(es.nav)) expect(src, `nav.${key} sin usar`).toContain(`c.nav.${key}`);
  });

  it('las imágenes del sitio existen en public/', () => {
    for (const p of ['logo.webp', 'favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'og.png']) {
      expect(existsSync(new URL(`../public/${p}`, import.meta.url)), p).toBe(true);
    }
  });
});
