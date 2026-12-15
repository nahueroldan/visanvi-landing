import { getViteConfig } from 'astro/config';

// getViteConfig carga el plugin de Astro: permite renderizar componentes .astro con el Container API en los tests.
// setup-content.ts reemplaza `astro:content` para no depender de `.astro/data-store.json` (solo existe tras un build).
// testTimeout/hookTimeout: levantar PGlite (WASM) en el runner del CI puede tardar más de los 5 s por defecto.
export default getViteConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup-content.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
} as never);
