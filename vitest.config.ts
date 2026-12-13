import { getViteConfig } from 'astro/config';

// getViteConfig carga el plugin de Astro: permite renderizar componentes .astro con el Container API en los tests.
export default getViteConfig({ test: { include: ['tests/**/*.test.ts'] } } as never);
