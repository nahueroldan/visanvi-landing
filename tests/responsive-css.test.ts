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

describe('hero: logo grande en escritorio, oculto en celular', () => {
  const home = read('src/components/HomeSections.astro'); // la portada vive en HomeSections
  const logoBlock = home.match(/<div class="hero-in relative[^"]*"[^>]*>\s*<div class="logo-frame[\s\S]*?<\/div>/)?.[0] ?? '';
  it('el bloque del logo está oculto por debajo de lg y visible desde lg', () => {
    expect(logoBlock).toContain('hidden');
    expect(logoBlock).toContain('lg:block');
  });
  it('el logo del hero crece en escritorio', () => {
    expect(home).toContain('xl:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]');
    expect(home).toMatch(/lg:grid-cols-\[minmax\(0,1fr\)_minmax\(0,24rem\)\]/);
  });
  it('la imagen conserva alt, tamaño y no fuerza prioridad alta', () => {
    expect(logoBlock).toContain('alt={c.hero.logoAlt}');
    expect(logoBlock).toContain('width="302"');
    expect(logoBlock).not.toContain('fetchpriority');
  });
});

describe('animación de talleres vigentes', () => {
  const motion = css.match(/@media \(prefers-reduced-motion: no-preference\) \{[^}]*(?:event-ring|date-breathe)[\s\S]*?\n\}/)?.[0] ?? '';
  it('solo se activa dentro de prefers-reduced-motion: no-preference', () => {
    expect(motion).toContain('.event-live::after');
    expect(motion).toContain('.date-pulse');
    const outside = css.replace(motion, '');
    expect(outside).not.toMatch(/animation:[^;]*(event-ring|date-breathe)/);
  });
  it('los keyframes animan solo transform y opacity', () => {
    for (const name of ['event-ring', 'date-breathe']) {
      const body = css.match(new RegExp(`@keyframes ${name} \\{([^\\n]*)\\}`))?.[1] ?? '';
      expect(body).not.toBe('');
      const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
      expect(props.length).toBeGreaterThan(0);
      for (const p of props) expect(['opacity', 'transform']).toContain(p);
    }
  });
  it('solo los eventos reales llevan la clase, sin style inline', () => {
    const card = read('src/components/EventCard.astro');
    expect(card).toContain("!e.mock && 'event-live'");
    expect(card).toContain("n === 0 && !e.mock && 'date-pulse'");
    expect(card).not.toMatch(/style=\{?[^>]*(event-live|date-pulse)/);
  });
});

describe('acceso a la administración en el footer', () => {
  const home = read('src/components/HomePage.astro');
  const site = JSON.parse(read('src/content/site/es.json'));
  const link = home.match(/<a href="\/admin"[^>]*>[^<]*<\/a>/)?.[0] ?? '';
  it('existe, relativo, nofollow y con objetivo táctil de 44 px', () => {
    expect(link).toContain('rel="nofollow"');
    expect(link).toContain('min-h-11');
    expect(link).toContain('{c.footer.admin}');
    expect(site.footer.admin).toBe('Administración');
  });
  it('vive en el footer y no en el menú principal; no se muestra en la vista previa', () => {
    const footer = home.slice(home.indexOf('<footer'));
    expect(footer).toContain('href="/admin"');
    expect(home.slice(0, home.indexOf('<footer'))).not.toContain('href="/admin"');
    expect(footer).toContain('{!preview && <>');
  });
});
