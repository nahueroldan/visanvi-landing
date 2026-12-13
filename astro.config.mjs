// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import icon from 'astro-icon';
import sitemap from '@astrojs/sitemap';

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
  integrations: [
    icon(),
    sitemap({
      // "/" es solo un redirect a /es/
      filter: (page) => new URL(page).pathname !== '/',
      i18n: { defaultLocale: 'es', locales: { es: 'es', en: 'en' } } }),
  ],
  i18n: {
    defaultLocale: 'es',
    locales: ['es', 'en'],
    routing: { prefixDefaultLocale: true, redirectToDefaultLocale: false },
  },
  vite: { plugins: [tailwindcss()] },
});
