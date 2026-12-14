# visanvi-landing

Landing de Visanví Garden (@visanvi.garden): macetas pintadas a mano, kokedamas, talleres y ferias en Zona Norte, Buenos Aires. Solo en español. Sitio público estático, sin cookies ni analítica; el panel `/admin` usa solo cookies técnicas de sesión.

## Stack

- Astro 7 y TypeScript, Tailwind CSS v4
- Content collections con esquema Zod (textos, eventos y galería)
- astro-icon con Phosphor, @astrojs/sitemap
- Tipografías self-hosted con Fontsource: Kaushan Script (títulos), Caveat (anotaciones), Nunito (texto y botones) y Cormorant Garamond (sobretítulos en mayúsculas)
- Vitest para tests y un smoke test del build, ambos corren en CI (GitHub Actions)

## Comandos

| Comando | Qué hace |
|---|---|
| `npm install` | Instala dependencias |
| `npm run dev` | Servidor de desarrollo en localhost:4321 |
| `npm run typecheck` | Chequeo de tipos con `astro check` y `tsc` |
| `npm test` | Tests de contenido, eventos, galería, panel, seguridad y links de WhatsApp (Vitest) |
| `npm run build` | Genera el sitio estático en `dist/client/` (y las rutas del panel, `/admin` y `/api`, en `dist/server/`) |
| `npm run preview` | Sirve `dist/` localmente |
| `npm run smoke` | Revisa `dist/client/` después del build (páginas, SEO, WhatsApp, eventos, galería). Con `SITE_STRICT=1` falla si quedan `[Editar]` o ejemplos (`mock`). Requiere `npm run build` antes |
| `npm run og` | Regenera `public/og.png` con Chromium, las fuentes y el logo. Requiere Chromium: `npx playwright install chromium`, o `CHROMIUM_PATH` con la ruta al ejecutable |

## Editar contenido

El formato de los textos, los eventos y la galería está en [docs/contenido.md](docs/contenido.md), junto con la lista de material de ejemplo (`mock`) que hay que reemplazar por fotos, videos y testimonios reales.

- Textos: `src/content/site/es.json`
- Talleres y ferias: `src/content/data/events.json` (los eventos pasados no se muestran)
- Galería: `src/content/data/gallery.json`

## Variables de entorno

| Variable | Descripción |
|---|---|
| `SITE_URL` | Dominio público, por ejemplo `https://visanvi.example`. Define canonical, sitemap, `robots.txt` y `og:image`. Si no está definida se usa `https://example.com` y el build muestra una advertencia. |
| `SITE_STRICT` | Con `SITE_STRICT=1`, el build falla si el dominio contiene `example.com`. Usarlo en el deploy a producción. |

```sh
SITE_URL=https://tu-dominio.com SITE_STRICT=1 npm run build
```

## Panel admin (etapa 2)

Un panel `/admin` para que las dueñas suban fotos y administren eventos sin tocar código. **Para operarlo (variables, altas y bajas, celular perdido, secretos, restaurar, build caído, checklist de salida a producción): [`docs/operacion.md`](docs/operacion.md).** Diseño y plan de PRs en [`docs/admin-design.md`](docs/admin-design.md); plantilla de variables en `.env.example`.

- Sin `DATABASE_URL_RO` el sitio usa los JSON de `src/content/data/`, como hasta ahora.
- Con `VERCEL_ENV=production` y sin esa variable el build falla a propósito.
- `npm run db:migrate` aplica `db/migrations/*.sql` con `DATABASE_URL`.
- Eventos: `/admin/eventos` (crear, editar, borrador o publicado, papelera con "Restaurar" por 30 días). Guardar no cambia el sitio: marca "Hay cambios sin publicar".
- Publicar: el botón "Publicar cambios" de `/admin` llama al deploy hook (`DEPLOY_HOOK_URL`), como máximo una vez cada 2 minutos. Sin hook configurado responde un error claro y no pierde los cambios.
- Galería: `/admin/galeria` (subir foto o video, editar título, descripción obligatoria, categoría y orden, borrador o publicado, papelera con "Restaurar" por 30 días). Las fotos se achican en el navegador (1600 px, WebP) y los videos (mp4 o webm, 30 MB, 45 s) se suben directo a Vercel Blob; el servidor verifica cada archivo antes de registrarlo. Necesita `BLOB_READ_WRITE_TOKEN` (y opcionalmente `BLOB_PUBLIC_BASE_URL`); sin él el panel dice "Subida no configurada".
- Textos: `/admin/textos` (por sección: portada, qué hacemos, talleres, galería, clientes con testimonios, cómo encargar, preguntas frecuentes y contacto; solo una lista blanca, ver `src/lib/editable-texts.ts`). Lo editado queda como borrador, con "Volver al texto original" por campo, y se superpone a `es.json` al construir. Necesita la migración 004.
- Vista previa: `/admin/vista-previa` muestra la home con los borradores (marcados "Borrador") antes de publicar, con la misma CSP estricta del panel. Detalle en [`docs/admin-design.md`](docs/admin-design.md#textos-editables-y-vista-previa).
- Cron diario: `vercel.json` agenda `/api/cron/daily` a las 03:00 de Argentina. Reconstruye el sitio con todo lo guardado (los eventos vencidos pasan a pasados; los borradores nunca aparecen) y purga eventos y media borrados de más de 30 días (con sus archivos), archivos huérfanos de más de 7 días (con guardas), ventanas viejas de rate limit, sesiones vencidas y registros de auditoría de más de un año. Exige `CRON_SECRET`; sin él responde 503. El resultado de la última corrida (fecha, qué borró, errores) se ve en `/admin`, sección Limpieza automática.
- Sesiones: "Cerrar todas mis sesiones" cierra solo las propias; "Cerrar las sesiones de todas" (con página de confirmación) cierra las de todas las administradoras, por si se pierde un celular.
- Seguridad: CSP estricta y cabeceras para `/admin` y `/api` (`src/lib/security-headers.ts`), y cabeceras básicas para todo el sitio (`vercel.json`). Detalle en [`docs/operacion.md`](docs/operacion.md#10-cabeceras-de-seguridad).

## CI

`.github/workflows/ci.yml` corre en cada pull request y en `main`: `npm run typecheck`, `npm test`, `npm run build` y `npm run smoke`.

## Estructura

```text
astro.config.mjs          Configuración y guardia de dominio
docs/contenido.md         Formato de eventos y galería, y material de ejemplo a reemplazar
docs/operacion.md         Runbook del panel: variables, altas, secretos, restauración y salida a producción
docs/admin-design.md      Diseño del panel y notas de implementación por PR
public/                   Logo, favicon, og.png y mocks ilustrados (public/mock)
scripts/                  Imagen OG y smoke test del build
tests/                    Tests de Vitest
src/components/           EventCard, Gallery (lightbox), Leaf, ExtLink
src/content/site/es.json  Textos
src/content/data/         events.json y gallery.json
src/content.config.ts     Colecciones (loader: base o JSON)
src/lib/                  Esquemas, db.ts y origen de datos del loader
db/migrations/            Migraciones SQL del panel admin
src/lib/                  Esquemas Zod, filtrado de eventos y links de WhatsApp
src/layouts/Layout.astro  Head, SEO, JSON-LD y scripts
src/pages/es/             Landing y privacidad
src/styles/global.css     Tema (paleta y tipografías) y animaciones
```
