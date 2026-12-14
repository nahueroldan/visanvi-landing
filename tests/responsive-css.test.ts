import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('src/styles/global.css');
const rule = (selector: string) => {
  const m = css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.[\]]/g, '\\$&')} \\{([^}]*)\\}`));
  return m?.[1] ?? '';
};

describe('layout responsive (CSS)', () => {
  it('el panel del menú scrollea dentro del viewport dinámico', () => {
    const r = rule('.menu-panel');
    expect(r).toContain('max-height: calc(100dvh');
    expect(r).toContain('overflow-y: auto');
    expect(r).toContain('overscroll-behavior: contain');
  });

  it('el lightbox cabe en horizontal y scrollea si hace falta', () => {
    const lb = rule('.lightbox');
    expect(lb).toContain('max-height: calc(100dvh');
    expect(lb).toContain('overflow: auto');
    expect(rule('.lb-media')).toContain('svh');
    expect(css).not.toMatch(/\d\s*vh\b/);
  });

  it('el botón de cerrar queda dentro del diálogo', () => {
    expect(rule('.lb-close')).not.toMatch(/-\d+px/);
  });

  it('los :hover propios solo aplican con puntero que puede hacer hover', () => {
    const outside = css.replace(/@media \(hover: hover\) \{[^\n]*\}/g, '').replace(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/g, '');
    expect(outside).not.toContain(':hover');
  });

  it('backdrop-filter lleva su versión con prefijo', () => {
    expect(css).toContain('-webkit-backdrop-filter');
  });
});

describe('contenido del hero', () => {
  const site = JSON.parse(read('src/content/site/es.json'));
  it('highlight sigue siendo parte del título y no deja una "a" huérfana', () => {
    expect(site.hero.title.includes(site.hero.highlight)).toBe(true);
    expect(site.hero.highlight).toContain('a mano');
  });
});

describe('panel', () => {
  it('la ayuda de fecha no promete un formato que el selector no muestra', () => {
    expect(read('src/components/EventForm.astro')).not.toContain('año-mes-día');
  });
});
