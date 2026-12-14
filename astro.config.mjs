// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import icon from 'astro-icon';
import sitemap from '@astrojs/sitemap';
import vercel from '@astrojs/vercel';

// Dominio: SITE_URL (ver README). Sin definirla se usa un placeholder y se avisa.
const usingFallback = !process.env.SITE_URL;
const site = process.env.SITE_URL || 'https://example.com';
if (site.includes('example.com')) {
  if (process.env.SITE_STRICT === '1') {
    throw new Error('SITE_STRICT=1: el site contiene "example.com". Definí SITE_URL con el dominio real.');
  }
  // La advertencia solo importa al construir; en dev sería ruido.
  if (usingFallback && process.argv.includes('build')) {
    console.warn('\n[astro.config] ADVERTENCIA: SITE_URL no está definida, se usa https://example.com. Canonical, sitemap, robots y og:image saldrán con ese dominio.\n');
  }
}

// https://astro.build/config
export default defineConfig({
  site,
  // Estático por defecto; solo /admin/** y /api/** llevan `prerender = false`.
  adapter: vercel(),
  // Nunca estilos inline: la CSP del panel (style-src 'self') no los admite y una hoja chica podría inlinarse sola.
  build: { inlineStylesheets: 'never' },
  integrations: [
    icon(),
    // "/" es solo un redirect a /es/
    sitemap({ filter: (page) => { const p = new URL(page).pathname; return p !== '/' && !/^\/(admin|api)(\/|$)/.test(p); } }),
  ],
  vite: { plugins: [tailwindcss()] },
});
