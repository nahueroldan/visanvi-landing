import { getViteConfig } from 'astro/config';

// getViteConfig carga el plugin de Astro: permite renderizar componentes .astro con el Container API en los tests.
// setup-content.ts reemplaza `astro:content` para no depender de `.astro/data-store.json` (solo existe tras un build).
export default getViteConfig({ test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup-content.ts'] } } as never);
