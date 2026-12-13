# Panel `/admin` (etapa 2): diseño

Diseño del `architect`. Las dueñas y el desarrollador (3 admins, identificados por email de Google) suben fotos y videos y administran eventos sin tocar código. Nadie más.

## Arquitectura

- **Archivos:** Vercel Blob (store público, nombres inmutables con sufijo aleatorio).
- **Metadatos:** Neon Postgres. Tablas `events`, `media`, `sessions`, `rate_limits`, `site_state`, `audit_log`.
- **Sitio público:** sigue 100% estático. Un loader inline en `src/content.config.ts` reemplaza `file()` en `events` y `gallery` y lee en el build con un rol de solo lectura (`DATABASE_URL_RO`) sobre vistas que exponen solo lo publicado.
- **Sin base configurada:** el loader usa `src/content/data/*.json` (fixtures). Con `VERCEL_ENV=production` y sin base, lanza error.
- **Si la base falla en el build:** falla el build y Vercel mantiene el deploy anterior.
- **Adapter:** `@astrojs/vercel` en modo híbrido. Solo `/admin/**` y `/api/**` llevan `export const prerender = false`.
- **Fuente de verdad del esquema:** `src/lib/schemas.ts` (Zod), compartido por API, loader y colecciones.
- **Estados:** `draft`, `published`, `deleted` (soft delete). Guardar nunca despliega: marca `site_state.dirty` y el panel muestra "Hay cambios sin publicar" con el botón **Publicar cambios**, que llama al deploy hook (`DEPLOY_HOOK_URL`) con cooldown de 2 minutos guardado en la base.
- **Cuándo sale un cambio:** los borradores no aparecen en el sitio. Los cambios a eventos ya publicados salen al apretar Publicar cambios o, a más tardar, en la actualización automática de las 3 de la mañana (el cron reconstruye con todo lo guardado, aunque nadie haya publicado). Los textos del panel dicen esto.
- **Cron diario** (`/api/cron/daily`, protegido con `CRON_SECRET`): rebuild para que los eventos vencidos pasen a pasados, purga de borrados de más de 30 días y blobs huérfanos.
- **Fechas:** `date` (YYYY-MM-DD) y `start_time`/`end_time` (HH:mm) en hora local; "pasado" se calcula con `SITE_TZ` (America/Argentina/Buenos_Aires).

## Autenticación

- Google OAuth directo con `arctic` (código + PKCE, scopes `openid email`, `state` y verificador en cookie HttpOnly de 10 min).
- Validar `email_verified === true`, `iss`, `aud`; email en minúsculas contra `ADMIN_EMAILS` (variable de entorno). El middleware revalida la allowlist en cada request: quitar un email corta el acceso al instante.
- Sesión: token aleatorio de 256 bits en cookie `__Host-session` (HttpOnly, Secure, SameSite=Lax, Path=/). En la base solo el SHA-256. 30 días deslizantes, tope 90. Botón "Cerrar todas las sesiones".
- CSRF: SameSite=Lax y verificación estricta de `Origin` en todo método distinto de GET.
- Rate limit en Postgres (upsert por ventana): callback 10/min por IP, mutaciones 60/min por sesión, tokens de subida 30/hora por usuaria, publicar 1 cada 2 min.
- El middleware devuelve de inmediato para rutas que no son `/admin` ni `/api`.
- `/admin` con `noindex`, `Cache-Control: no-store`, `Disallow` en robots y fuera del sitemap.

## Subidas

- **Imágenes (en el cliente):** redimensionar a 1600 px de lado largo más miniatura de 480 px, salida WebP q0.82 (si el navegador devuelve otro tipo, JPEG q0.85). Eso elimina EXIF y GPS. `accept="image/jpeg,image/png,image/webp"`.
- **Videos:** sin transcodificar, solo `video/mp4` o `video/webm`, máximo 30 MB y 45 s. El poster se extrae en el cliente (frame a 1 s) y se sube aparte. Si el navegador no decodifica el video, se rechaza.
- **Subida directa a Blob** con `@vercel/blob/client` y `handleUpload`: `onBeforeGenerateToken` exige sesión de admin y rate limit, y fija `allowedContentTypes`, `maximumSizeInBytes`, `addRandomSuffix` y un pathname con regex.
- **Registro server-side** (`POST /api/admin/media`): validar que la URL sea de nuestro store, `head()` para tamaño y content-type, leer los primeros bytes y verificar magic number real; si algo falla, `del()` del blob. No depender de `onUploadCompleted`.
- **Accesibilidad:** `alt_es` obligatorio (5 a 200 caracteres) en el esquema, la API (422), el formulario y el loader (descarta filas inválidas con `console.warn`). El smoke falla si algún `<img>` de `dist/` no tiene alt o falta `width`/`height`. Videos con `controls`, `preload="none"`, sin autoplay, con poster.
- Las descripciones se renderizan como texto plano escapado; el link de reserva es solo `https`.

## Notas de implementación (PR 1)

- **Adapter en Astro 7:** `@astrojs/vercel` 12 acepta la salida estática por defecto de Astro y respeta `export const prerender = false` por ruta, así que el supuesto del diseño se cumple sin cambios. Con el adapter sin rutas dinámicas, `dist/` queda igual y además se genera `.vercel/output/` (ya ignorado).
- **Driver:** `@neondatabase/serverless` por HTTP para consultas sueltas (loader y runtime). Los tests no lo usan: PGlite implementa la misma interfaz `Db` (`tests/helpers/pglite.ts`). `scripts/migrate.mjs` usa el `Pool` por WebSocket (el HTTP no admite varias sentencias por mensaje) con el `WebSocket` global de Node 22.
- **Nombres:** la base usa `start_time`, `end_time`, `whatsapp_message`, `alt_es` y `sort_order`; el loader los traduce a la forma actual de las colecciones (`time`, `whatsappMessage`, `alt`, `order`), que no cambia.
- **Esquema de fechas:** el esquema de eventos aceptaba `2026-02-31` (JS lo normaliza); ahora lo rechaza.
- **Rol de solo lectura:** se crea a mano en Neon con el nombre `visanvi_ro`; la migración le da `SELECT` sobre las vistas si existe. Las vistas corren con permisos de su dueño, por lo que el rol no necesita acceso a las tablas.
- **Producción:** con `VERCEL_ENV=production` el build falla sin `DATABASE_URL_RO`. Antes de mergear este PR a `main`, configurar la base en Vercel o el deploy de producción fallará (el anterior se mantiene).

## Notas de implementación (PR 2: autenticación)

- **Sin migración 002:** `sessions`, `rate_limits` y `audit_log` de la 001 ya tienen todo lo necesario (hash, `last_seen_at`, `expires_at`, `absolute_expires_at`, ventana y contador).
- **Salida del build:** con rutas SSR, Astro separa la salida en `dist/client` (estático) y `dist/server`. El HTML público es byte a byte el mismo que en `main`; solo cambia `robots.txt` (`Disallow: /admin` y `/api`). `scripts/smoke.mjs` lee `dist/client` si existe. `/admin` usa solo clases Tailwind que ya estaban en la hoja compartida (si se agregan clases nuevas, cambia el hash del CSS, no el HTML).
- **Módulos:** `src/lib/auth.ts` (allowlist, claims, `completeLogin`), `session.ts` (token, SHA-256, cookie), `ratelimit.ts`, `origin.ts`, `audit.ts`, `http.ts`, y `guard.ts` con la lógica del middleware sin imports de Astro (así se prueba con Vitest). `src/middleware.ts` solo la conecta.
- **Rutas:** `GET /api/auth/login`, `GET /api/auth/callback`, `POST /api/auth/logout`, `POST /api/admin/sessions/revoke-all`, `/admin`. El destino tras el login es fijo (`/admin`): no hay parámetro de redirección.
- **Cookies:** `__Host-session` y `__Host-oauth` (HttpOnly, Secure, SameSite=Lax, Path=/, sin Domain). Solo en `http://localhost`, `127.0.0.1` o `[::1]` se usan `session` y `oauth` sin Secure; un http en otro host sigue con Secure y `__Host-` (falla cerrado). La cookie de OAuth vale 10 min, es de un solo uso y lleva `state.verifier`.
- **Callback:** rate limit por IP (hasheada) antes de cualquier otra cosa; compara `state` en tiempo constante; valida `iss`, `aud`, `exp`, `sub`, `email_verified === true`. Cuenta no verificada, fuera de la lista o con token inválido: el mismo 403 genérico y ninguna fila en `sessions`. `arctic` decodifica el id_token sin verificar la firma: se confía en que viene directo del endpoint de tokens de Google por TLS (flujo de código con PKCE).
- **Middleware (corregido tras la auditoría):** Astro enruta con `decodeURI` (no decodifica `%2F` ni resuelve `..`), así que decidir con `decodeURIComponent` sobre la ruta cruda permitía un bypass (`/api/admin/events/x%2F..%2F..%2F..%2Fauth%2Flogin` se tomaba por la ruta pública de login). Ahora: (1) es pública solo una ruta cuyo `context.routePattern` (lo que Astro realmente enrutó) es exactamente `/api/auth/login`, `/callback` o `/logout` y cuyo pathname crudo coincide; (2) es protegida si el patrón enrutado cae bajo `/admin` o `/api`, o si cualquiera de las vistas de la ruta cruda (cruda, `decodeURI`, decodificación agresiva con `..` resueltos) cae ahí, o si no se puede decodificar; sin `routePattern` la ruta es siempre protegida; (3) defensa en profundidad, revisando tanto `url.pathname` (que Astro entrega decodificado con `decodeURI`) como la ruta cruda de `request.url` (donde sí quedan `%5c` y `%2e`), de modo que funciona aunque se ignore el `routePattern`: en rutas protegidas, cualquier `%2f`, `%5c`, `%2e`, `%25` (doble codificación), `\` o segmento `.`/`..` responde 400 antes de mirar la sesión. Orden: evasión (400) → Origin (403) → rutas de login → sesión (401 o redirect) → allowlist → rate limit de mutaciones (429). Las respuestas bajo `/admin` y `/api` llevan `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `X-Frame-Options: DENY` y `Content-Security-Policy: frame-ancestors 'none'`.
- **Rate limit por IP:** la clave es HMAC-SHA256 de la IP con `RATE_LIMIT_SECRET` (IPv6 agrupada por /64, IPv4 mapeada como IPv4). Sin ese secreto, login y callback responden 503 (falla cerrado) salvo en `astro dev` explícito (`import.meta.env.DEV` y ninguna señal de producción: `NODE_ENV=production`, `VERCEL_ENV` o `import.meta.env.PROD`), el único caso con valor por defecto. `login_denied` se escribe como máximo 5 veces por minuto por IP; las filas viejas de `rate_limits` se purgan en cada callback.
- **Sesión:** se desliza como máximo una vez cada 5 minutos (y entonces se renueva la cookie). Quitar un email de `ADMIN_EMAILS` borra todas sus sesiones en el siguiente request.
- **Auditoría:** `login`, `login_denied` (sin email, solo el motivo), `logout`, `revoke_all_sessions`, `session_cut`.
- **Pendiente para PRs siguientes:** CSP y demás headers (PR 7), tokens de subida y publicar con su rate limit.

## Notas de implementación (PR 3: CRUD de eventos)

- **Migración:** `events`, `audit_log` y `site_state` de la 001 alcanzan; la 002 (`form_tokens`) llegó después, ver las correcciones tras la revisión.
- **Ids:** los eventos usan `text` (no uuid ni entero): el servidor genera el id como slug del título más 6 hex aleatorios (`taller-de-macetas-a1b2c3`). Los ids de ruta se validan con `^[a-z0-9-]{1,80}$` (`parseEventId`); cualquier otra cosa (`%2f`, `%25`, `..`, mayúsculas, vacío, largo) da 404 sin tocar la base. Las evasiones además ya las corta el middleware con 400.
- **Atomicidad:** `src/lib/events-repo.ts` hace cada mutación en UNA sentencia con CTE (`UPDATE ... RETURNING` + `INSERT INTO audit_log` + `UPDATE site_state SET dirty = true`). El driver HTTP de Neon no tiene transacciones entre consultas, y así los tres cambios ocurren o ninguno. Si el evento no existe (o ya está en la papelera) no se escribe auditoría ni se marca `dirty`.
- **Estados:** crear y editar aceptan `draft` o `published`; `deleted` solo se alcanza con "A la papelera" (soft delete, `deleted_at`) y se sale con "Restaurar", que devuelve el evento como borrador. Un evento borrado no se edita ni cambia de estado.
- **Formularios sin JS:** todos son `POST` clásicos con redirect 303. Con errores de validación el endpoint guarda `{errores, valores}` en una cookie de un solo uso (`__Host-flash`, HttpOnly, 2 min) y redirige al formulario, que responde 422 con el resumen de errores (con `autofocus`), cada campo con `aria-invalid` y `aria-describedby` (ayuda y error) y los valores conservados. Si la descripción no entra en la cookie (4 KB) se omite al volver a mostrar. El texto de los mensajes de resultado sale de una lista fija (`?ok=clave`); la URL nunca aporta texto.
- **Validación (`src/lib/event-form.ts`):** título 120, lugar 160, descripción 2000, mensaje de WhatsApp 300 y link 500 caracteres; fin estrictamente posterior al inicio; link de reserva solo `https://`; se rechaza el carácter NUL. El repositorio vuelve a validar (`assertEventInput` y `dbEventSchema`) antes de escribir.
- **Escape:** las descripciones y todos los textos se renderizan como texto (Astro escapa); nunca se usa `set:html`. Hay tests que renderizan las páginas con el Container API de Astro (`vitest.config.ts` usa `getViteConfig` para eso).
- **Rutas:** páginas `/admin/eventos`, `/admin/eventos/nuevo`, `/admin/eventos/[id]`; endpoints `POST /api/admin/eventos` y `POST /api/admin/eventos/[id]/{editar,estado,borrar,restaurar}`. El guard los cubre sin cambios (todo bajo `/admin` y `/api`).
- **CSS:** el panel usa clases `adm-*` en un `<style is:global>` de `AdminLayout.astro` (solo se carga en las páginas del panel) y las clases ya existentes (`btn`, `paper`, `chip`). Tailwind escanea todo el repositorio, incluidos tests y docs: una palabra suelta que coincida con una utilidad agrega CSS a la hoja compartida y cambia el hash en el HTML público. Se verifica con `diff -r` de `dist/client` contra un build de `main`.

## Notas de implementación (PR 4: publicar y cron)

- **Sin migración 002:** `site_state.last_publish_at` y `dirty` de la 001 bastan para el cooldown. No se agregó ninguna columna.
- **Cooldown atómico (`src/lib/publish.ts`):** el turno se reserva con un solo `UPDATE site_state SET last_publish_at = now() WHERE dirty AND (last_publish_at IS NULL OR last_publish_at <= now() - 120 s)`. Si dos pedidos llegan juntos, Postgres serializa el `UPDATE` y el segundo ve la fecha recién escrita, así que no gana. Nunca se lee y después se escribe. El reloj es el de la base (evita desfases con el de la función).
- **Orden:** (1) reservar el turno; (2) `POST` al hook con timeout de 8 s y sin seguir redirecciones; (3) si respondió 2xx, limpiar `dirty` solo si no hubo cambios guardados desde la reserva (`last_change_at < reservado`); un cambio guardado mientras corría el hook queda pendiente. Si el hook falla (red, timeout, no 2xx) `dirty` no se toca, se devuelve `last_publish_at` al valor anterior para poder reintentar enseguida y se audita `publish_failed` con el motivo (`http_500`, `TimeoutError`...). Si el proceso muere con el hook en vuelo, `dirty` sigue en `true` y a los 2 minutos se puede reintentar.
- **Sin hook:** `DEPLOY_HOOK_URL` ausente o que no sea una URL https responde `not_configured` (503 en JSON, mensaje claro en el panel) sin reservar el turno ni limpiar `dirty`. La URL del hook es un secreto: no se loguea ni se guarda en `audit_log`.
- **Panel:** el banner de `/admin` (Hay cambios sin publicar, botón Publicar cambios, último publicado en hora de Argentina) envía un `POST` clásico a `/api/admin/publish`, que redirige 303 a `/admin?p=<clave>`; el texto sale de una lista fija. Con `Accept: application/json` responde 200 (`published`, `nothing_to_publish`), 429 con `Retry-After` (`cooldown`), 503 (`not_configured`) o 502 (`hook_failed`).
- **Cron (`GET /api/cron/daily`):** `vercel.json` lo agenda `0 6 * * *` (UTC), es decir 03:00 en Argentina. Vercel envía `Authorization: Bearer ${CRON_SECRET}` cuando la variable existe en el proyecto. El endpoint responde 503 sin `CRON_SECRET`, 401 si el encabezado no coincide (comparación con `safeEqual`: hash SHA-256 de ambos lados y `timingSafeEqual`) y no toca la base ni el hook antes de autenticar. Después purga (eventos borrados hace más de 30 días, ventanas de `rate_limits` de más de 1 hora y sesiones vencidas), y dispara el mismo deploy con `onlyIfDirty = false` (reconstruye aunque no haya cambios, para que los eventos vencidos pasen a pasados) respetando el cooldown. Una purga fallida no impide la reconstrucción; un hook caído responde 502 para que quede visible en los logs de Vercel. Pendiente para el PR 5: purga de media y de blobs huérfanos.
- **Cómo pasa por el middleware:** el cron no tiene sesión, así que `guard.ts` tiene un caso explícito y exacto (`isCronPath`): método `GET`, `routePattern` igual a `/api/cron/daily` y tanto `url.pathname` como la ruta cruda de `request.url` idénticos a esa cadena. Corre después de la defensa contra evasiones (400) y de la verificación de Origin, y recibe las mismas cabeceras (`no-store`, `noindex`, `frame-ancestors 'none'`). La barra final, las mayúsculas, `%2f`, `%25`, `%64`, otros métodos o un patrón distinto siguen dando 400 o 401. No se abrió ninguna otra ruta pública: la autorización de esta es el secreto, que verifica el endpoint.
- **Build sin base:** sin `DATABASE_URL_RO` el loader sigue usando los JSON de `src/content/data/`; el HTML público de `dist/client` es idéntico al de `main`.

## Notas de implementación (correcciones tras la revisión)

- **Textos:** el formulario, el banner de cambios pendientes y la ayuda dicen que los borradores no aparecen y que lo publicado sale al apretar Publicar cambios o, a más tardar, en la actualización automática de las 3 de la mañana. El cron no cambió. El mensaje de "publicado" dice que el sitio se actualiza en unos minutos y que, si no se ven los cambios, hay que avisar al desarrollador: la publicación no verifica que el build termine bien.
- **Mensajes de resultado:** claves distintas al crear (`creado_borrador`, `creado_publicado`); `guardado`, `estado` y `creado_publicado` avisan "Todavía no está en el sitio: publicá los cambios desde el Panel" con link a `/admin`. El listado ofrece "Marcar como publicado" (cambia el estado, no publica el sitio) y muestra el mismo banner de cambios pendientes que `/admin`.
- **Fechas:** el año se acota a 2020-2100 con un mensaje claro (`0000-01-01` llegaba a Postgres y daba 500). Además, `adminPost` (`src/lib/admin-http.ts`) envuelve todos los endpoints del panel: un error inesperado (por ejemplo de la base) se registra con nombre y código, nunca el mensaje, y responde 500 amigable.
- **Errores amigables:** `problem()` (`src/lib/http.ts`) responde una página (`errorPage`) con link de vuelta cuando el cliente es un navegador (`Accept` contiene `text/html` y no `application/json`) y JSON en cualquier otro caso. Lo usan el guard (400, 401, 403, 429) y los endpoints (400, 404, 500, 503). Una sesión vencida al guardar muestra "Tu sesión venció, volvé a entrar" con link al login. La página de un evento inexistente o borrado también es amigable.
- **Doble envío:** el formulario de alta lleva un token de un solo uso (`form_token`, 18 bytes aleatorios generados al mostrar el formulario). La migración `002_form_tokens.sql` guarda solo su SHA-256, y el alta reclama el token y crea el evento en la misma sentencia (CTE): dos envíos con el mismo token crean un solo evento y el segundo redirige con el aviso "ya se había creado". Un alta inválida no consume el token. El cron borra los tokens de más de 7 días. Además, un script del layout del panel deshabilita el botón al enviar; sin JS el formulario funciona igual.
- **Cookie de formulario:** si la descripción se descarta por tamaño, el campo muestra el error "No pudimos conservar la descripción: volvé a pegarla".
- **Link de reserva:** se guarda `URL.href` (normalizado) y se rechazan usuario/contraseña y espacios, tabs o comillas.

## Plan de PRs (cada uno con typecheck, test, build y smoke en verde)

1. **Base:** adapter, `schemas`, `db.ts` (interfaz `query(text, params)`), `db/migrations/001_init.sql`, `scripts/migrate.mjs`, loader con fallback a fixtures, `.env.example`. Tests de esquemas, del loader y de las migraciones sobre PGlite. Criterio: con fixtures, el HTML de `dist/` es equivalente al anterior.
2. **Autenticación:** middleware, `/api/auth/{login,callback,logout}`, sesión, rate limit, `/admin` mínimo. Criterio: una cuenta fuera de la allowlist recibe 403 y sin sesión `/admin` redirige y `/api/admin/*` responde 401.
3. **CRUD de eventos:** formularios HTML clásicos mobile-first, repositorio, auditoría y marcado de `dirty`.
4. **Publicar y cron:** `/api/admin/publish` con cooldown, `/api/cron/daily`, `vercel.json`, banner de cambios pendientes.
5. **Subida de media:** cliente (redimensión, poster), `handleUpload`, registro con magic bytes, borrar y restaurar.
6. **Galería pública:** consume la colección con alt, dimensiones y poster; ampliar el smoke.
7. **Endurecimiento:** CSP y headers para `/admin/*` y `/api/*`, cerrar todas las sesiones, purga de huérfanos, runbook en el README y política de privacidad.

## Riesgos principales

- Términos de Vercel Hobby (uso no comercial): evaluar Pro antes de publicar.
- iOS: HEIC, `toBlob` WebP en Safari y videos HEVC no se pudieron probar; hay fallback a JPEG y rechazo de videos no decodificables.
- Reversa: quitar el adapter y volver al loader de archivos; el sitio queda como antes.

## Lo que se necesita del dueño

Vercel (Blob store e integración de Neon, deploy hook, plan), cliente OAuth de Google (redirect `https://<dominio>/api/auth/callback` y `http://localhost:4321/api/auth/callback`), y las variables `ADMIN_EMAILS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DEPLOY_HOOK_URL`, `CRON_SECRET`, `RATE_LIMIT_SECRET`, `DATABASE_URL`, `DATABASE_URL_RO`, `BLOB_READ_WRITE_TOKEN`, `SITE_URL`, `SITE_TZ`.
