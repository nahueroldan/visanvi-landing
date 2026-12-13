# tu-marca

Landing bilingüe (es/en) de Tu Marca. Sitio estático, sin cookies ni analítica.

## Stack

- Astro 7 y TypeScript
- Tailwind CSS v4
- Content collections con esquema Zod
- astro-icon con Phosphor (interfaz) y simple-icons (logos de herramientas), y @astrojs/sitemap
- Tipografía Montserrat para todo el sitio y Geist Mono solo en la terminal y los chips (Fontsource)
- Vitest para tests y un smoke test del build, ambos corren en CI (GitHub Actions)

## Comandos

| Comando | Qué hace |
|---|---|
| `npm install` | Instala dependencias |
| `npm run dev` | Servidor de desarrollo en localhost:4321 |
| `npm run typecheck` | Chequeo de tipos con `astro check` y `tsc` |
| `npm test` | Tests de contenido y estructura (Vitest) |
| `npm run build` | Genera el sitio estático en `dist/` |
| `npm run preview` | Sirve `dist/` localmente |
| `npm run smoke` | Revisa `dist/` después del build (páginas, SEO, robots, sitemap). Requiere `npm run build` antes |
| `npm run new -- <destino> --name "Cliente" --email a@b.c` | Genera una landing nueva a partir de esta plantilla (ver abajo) |
| `npm run og` | Regenera `public/og.png` con Chromium y las fuentes del sitio. Requiere Chromium: `npx playwright install chromium`, o `CHROMIUM_PATH` con la ruta al ejecutable |

## Editar contenido

- La marca (nombre, cargo, temas del JSON-LD, theme-color, titular del copyright) está en el bloque `brand` de los JSON.
- Todo el texto visible está en `src/content/site/es.json` y `src/content/site/en.json`. Los dos archivos deben tener la misma estructura.
- La forma de esos JSON está validada por el esquema de `src/content.config.ts`: si falta un campo, el build falla.
- Los proyectos son archivos `.md` en `src/content/projects/`, uno por proyecto y por idioma (campo `lang`).

## Variables de entorno

| Variable | Descripción |
|---|---|
| `SITE_URL` | Dominio público, por ejemplo `https://tu-dominio.com`. Define canonical, sitemap, `robots.txt` y `og:image`. Si no está definida se usa `https://example.com` y el build muestra una advertencia. |
| `SITE_STRICT` | Con `SITE_STRICT=1`, el build falla si el dominio contiene `example.com`. Usarlo en el deploy a producción. |

```sh
SITE_URL=https://tu-dominio.com SITE_STRICT=1 npm run build
```

## CI

`.github/workflows/ci.yml` corre en cada pull request y en `main`: `npm run typecheck`, `npm test`, `npm run build` y `npm run smoke`. Para validar un deploy de producción en local, corré el build y el smoke con `SITE_URL` y `SITE_STRICT=1` definidos (el smoke también falla si encuentra `example.com`).

## Estructura

```text
astro.config.mjs        Configuración y guardia de dominio
public/                 Estáticos (favicon, og.png)
scripts/                Imagen OG, smoke test del build y generador de landings
tests/                  Tests de Vitest
src/content/site/       Textos es y en (JSON)
src/content/projects/   Proyectos (Markdown)
src/content.config.ts   Esquemas de las colecciones
src/layouts/Layout.astro  Head, SEO, JSON-LD y scripts
src/pages/[lang]/       Landing y privacidad por idioma
src/pages/robots.txt.ts robots.txt generado en build
src/styles/global.css   Tema y animaciones
```
