import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { siteSchema } from '../src/lib/schemas';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const es = JSON.parse(read('src/content/site/es.json'));
// Rastros de la plantilla (consultoría), de otro cliente o del autor, y placeholders
const BANNED = /\{\{|\}\}|lorem ipsum|Tu Marca|consultor[ií]a|presupuesto|Nahuel|linkedin/i;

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

  it('no dejan placeholders ni rastros de la plantilla en los textos', () => {
    for (const [path, s] of strings(es)) {
      expect(s, path).not.toMatch(BANNED);
      expect(s, path).not.toMatch(/\bTODO\b|mailto:/);
    }
  });

  it('no quedan rastros de la plantilla ni de otros proyectos en src, public, docs ni README', () => {
    const files = [
      ...walk('src'),
      ...walk('public').filter((f) => /\.(svg|json|txt|webmanifest)$/.test(f)),
      ...walk('docs'),
      new URL('../README.md', import.meta.url).pathname,
      new URL('../AGENTS.md', import.meta.url).pathname,
    ].filter((f) => /\.(astro|ts|mjs|json|css|md|svg|txt)$/.test(f));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(BANNED);
  });

  it('"[Editar]" solo puede aparecer en las preguntas frecuentes', () => {
    for (const [path, s] of strings(es)) {
      if (s.includes('[Editar]')) expect(path.startsWith('$.faq.items'), path).toBe(true);
    }
  });

  it('no hay email: el contacto es WhatsApp e Instagram', () => {
    expect(JSON.stringify(es)).not.toMatch(/[\w.-]+@[\w-]+\.[a-z]{2,}/i);
    expect('email' in es.contact).toBe(false);
  });

  it('los enlaces de sección del menú apuntan a ids que existen en la home', () => {
    const src = read('src/pages/es/index.astro') + read('src/components/HomePage.astro') + read('src/components/HomeSections.astro');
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
