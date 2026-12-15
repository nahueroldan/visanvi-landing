# Operación del panel: runbook

Guía para quien mantiene el sitio y el panel `/admin` de Visanví Garden. Está escrita para consultarla cuando algo pasa. El diseño técnico está en [admin-design.md](admin-design.md).

## Cómo está armado, en una frase

El sitio público es estático (se reconstruye en Vercel). El panel y su API corren como funciones de Vercel, guardan los datos en una base Neon y los archivos en Vercel Blob. Los cambios del panel salen al sitio cuando se aprieta **Publicar cambios** o en la actualización automática de las 3 de la mañana (hora de Argentina).

## 1. Variables de entorno

Se cargan en Vercel (Project → Settings → Environment Variables) y, para trabajar en local, en un archivo `.env` (plantilla: `.env.example`). Un cambio de variables solo se aplica en el próximo deploy: después de cambiar una, hay que redesplegar.

| Variable | Qué es | De dónde sale | Obligatoria |
|---|---|---|---|
| `SITE_URL` | Dominio público, con `https://` y sin barra final | Es el dominio definitivo del sitio | Sí en producción |
| `SITE_STRICT` | Con `1`, el build falla si el dominio sigue siendo `example.com` | La definís vos: `1` en producción | Recomendada |
| `SITE_TZ` | Zona horaria para decidir qué evento ya pasó | `America/Argentina/Buenos_Aires` | Sí |
| `DATABASE_URL` | Conexión de lectura y escritura a Neon (la usa el panel y `db:migrate`) | Neon → tu proyecto → Connect → conexión con rol de escritura | Sí |
| `DATABASE_URL_RO` | Conexión de solo lectura (la usa el build para leer lo publicado) | Neon → rol `visanvi_ro` (ver abajo) | Sí en producción: sin ella el build falla a propósito |
| `ADMIN_EMAILS` | Correos de las administradoras, separados por coma | Los correos de Google de cada una | Sí: vacía, nadie entra |
| `ADMIN_NAMES` | Nombre de cada administradora para el saludo del inicio ("Hola, Ana"). Formato `correo:Nombre,correo2:Nombre2` (ejemplo inventado: `ana@example.com:Ana,luz@example.com:Luz`). El correo no distingue mayúsculas; el nombre admite letras, espacios, apóstrofe, punto y guion (hasta 40 letras). Lo que no cumple se ignora sin avisar | Lo definís vos, en Vercel (son datos personales: no van al repositorio) | No: sin nombre el saludo es "Hola" |
| `ADMIN_HELP_WHATSAPP` | Número de WhatsApp al que escriben las usuarias del panel cuando necesitan ayuda. Solo dígitos, con código de país (por ejemplo `5491100000000`) | El número de quien mantiene el sitio | No: sin ella el panel muestra "Si necesitás ayuda, avisale a quien te armó la página." en lugar del botón |
| `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` | Credenciales del inicio de sesión con Google | Google Cloud Console → APIs y servicios → Credenciales → ID de cliente OAuth (aplicación web) | Sí |
| `RATE_LIMIT_SECRET` | Secreto para contar intentos por IP sin guardar la IP | Lo generás: `openssl rand -hex 32` | Sí en producción: sin él el login responde 503 |
| `DEPLOY_HOOK_URL` | Dirección que dispara un deploy (botón Publicar y cron) | Vercel → Settings → Git → Deploy Hooks (rama `main`) | Sí, para publicar |
| `CRON_SECRET` | Clave del cron diario | La generás: `openssl rand -hex 32`. Vercel la manda sola al cron | Sí: sin ella el cron responde 503 |
| `BLOB_READ_WRITE_TOKEN` | Token del almacenamiento de fotos y videos | Vercel → Storage → tu store de Blob (público) → conectar al proyecto | Sí, para subir archivos |
| `BLOB_PUBLIC_BASE_URL` | Solo si el store usa otro dominio para sus URLs | Dominio propio del store, con `https://` y sin ruta | No |
| `BLOB_PURGE_ORPHANS` | `1` activa la purga de archivos sueltos fuera de producción; `0` la apaga también en producción | La definís vos | No |

Notas:

- **Rol de solo lectura.** En Neon, creá un rol llamado `visanvi_ro` (Neon → Roles y bases). Si lo creás después de aplicar las migraciones, dale permiso a mano en el editor SQL: `GRANT SELECT ON v_public_events, v_public_media, v_public_texts TO visanvi_ro;`. El rol solo ve lo publicado.
- **Redirect de Google.** En el cliente OAuth, autorizá `https://<dominio>/api/auth/callback` y, para probar en local, `http://localhost:4321/api/auth/callback`. Pantalla de consentimiento en modo "Externo" o "Interno" según la cuenta; con la app en modo "Prueba", agregá a cada administradora como usuaria de prueba.
- **Un valor por entorno.** Producción, Preview y Development tienen variables separadas. Usá una base y un store de Blob distintos para Preview y Development: así un experimento no toca los datos reales (ver el checklist de salida).

## 2. Alta y baja de una administradora

1. Vercel → Settings → Environment Variables → `ADMIN_EMAILS`.
2. Agregá o quitá el correo (el mismo que usa en Google, separados por coma, sin espacios importantes: se comparan en minúsculas).
3. Redesplegá (Deployments → los tres puntos del último → Redeploy).
4. **Alta:** la persona entra a `/admin` y elige su cuenta de Google. El acceso está en el pie del sitio público (enlace discreto "Administración", junto a Privacidad); no está en el menú principal. `/admin` redirige al login de Google si no hay sesión.
5. **Baja:** el corte real es el redeploy. El panel revisa la lista `ADMIN_EMAILS` en cada pedido: apenas el deploy nuevo está activo, esa persona deja de entrar y sus sesiones se borran solas. Antes del redeploy no hay nada que apurar: apretar "Cerrar las sesiones de todas" no corta el acceso, porque mientras el correo siga en la lista puede volver a entrar con Google.

El panel tiene pensadas 3 personas. No hay otro modo de agregar usuarias: no hay registro.

## 3. Se perdió un celular (o una computadora)

El orden importa: primero hay que impedir que se pueda volver a entrar, y recién después cerrar lo que ya estaba abierto.

1. **Asegurar la cuenta de Google** de esa persona, desde otro dispositivo: myaccount.google.com → Seguridad → Tus dispositivos → cerrar sesión en el equipo perdido, y cambiar la contraseña. Sin esto, quien tenga el celular puede volver a entrar al panel con su sesión de Google.
   Si no se puede asegurar la cuenta (o la persona ya no debe tener acceso): quitá su correo de `ADMIN_EMAILS` y **redesplegá**. Ese deploy es el corte.
2. Entrá al panel desde otro dispositivo y apretá **Cerrar las sesiones de todas** (en `/admin/ajustes`, "Más opciones", sección Sesiones). Confirmá. Se cierran las sesiones de todas las personas; cada una vuelve a entrar con Google. No se borra ningún dato.
3. Si nadie puede entrar al panel: en Neon → SQL Editor, ejecutá `DELETE FROM sessions;`. Es instantáneo.
4. Revisá qué se hizo: `SELECT at, actor, action, entity, entity_id FROM audit_log ORDER BY at DESC LIMIT 50;`. Si ves algo raro, restaurá desde la papelera o la base (secciones 5 y 6).

"Cerrar todas mis sesiones" cierra solo las de quien lo aprieta, en todos sus dispositivos. Para un celular perdido usá el de todas, pero después del paso 1.

## 4. Rotar secretos

Siempre: cambiar el valor en Vercel y **redesplegar**. Si se filtró algo, además cerrá las sesiones de todas.

| Secreto | Cómo se rota | Qué se nota |
|---|---|---|
| `RATE_LIMIT_SECRET` | Generá uno nuevo (`openssl rand -hex 32`) y reemplazalo | Se reinician los contadores de intentos. Nada más |
| `CRON_SECRET` | Generá uno nuevo y reemplazalo | Vercel manda el nuevo desde el siguiente deploy. Hasta entonces el cron puede dar 401 |
| `DEPLOY_HOOK_URL` | Vercel → Git → Deploy Hooks: borrá el hook, creá otro y pegá su dirección | Hasta redesplegar, "Publicar cambios" avisa que no pudo |
| `BLOB_READ_WRITE_TOKEN` | Vercel → Storage → tu store → regenerá el token y actualizá la variable | Si cambia el store, las URLs viejas son de otro dominio: usá `BLOB_PUBLIC_BASE_URL` o revisá antes con el desarrollador |
| `GOOGLE_CLIENT_SECRET` | Google Cloud Console → Credenciales → tu cliente → crear un secreto nuevo, actualizar la variable, y recién después desactivar el viejo | Si se corta en el medio, el login da error hasta redesplegar |
| Contraseña de la base | Neon → Roles → restablecer la contraseña de cada rol y actualizar su variable. **Son dos roles con dos contraseñas:** restablecer la del rol de escritura cambia `DATABASE_URL`, pero no la de `visanvi_ro`; ese se restablece aparte y cambia `DATABASE_URL_RO` | El panel y el próximo build fallan hasta redesplegar con las variables nuevas. El sitio público ya publicado es estático y no se cae |

## 5. Restaurar un evento o una foto borrada

- **Hasta 30 días después de borrarlo:** `/admin/eventos` (Talleres y ferias) o `/admin/galeria` (Fotos y videos) → "Lo que sacaste de la página" → **Recuperar**. Vuelve como "Todavía no se muestra": revisalo, marcá como publicado y apretá Publicar cambios.
- **Pasados los 30 días:** la fila y los archivos se borran para siempre en la limpieza de las 3 de la mañana. Los archivos de Blob no tienen papelera. Un evento o los datos de una foto se pueden recuperar desde la base (sección 6); la foto en sí, no: hay que volver a subirla.

### Borrar algo de inmediato (pedido de privacidad)

La papelera no alcanza: un archivo en la papelera deja de aparecer en el sitio pero sigue accesible por su dirección directa hasta que la limpieza lo borra (30 días). Para sacarlo ya:

1. En el panel, mandalo a la papelera (así deja de salir en el sitio) y apretá Publicar cambios.
2. Anotá las direcciones del archivo. En Neon → SQL Editor: `SELECT id, src, thumb_src, poster FROM media WHERE id = '<id>';`
3. Borrá cada archivo del store (las tres columnas, las que no sean nulas) con el token de lectura y escritura: `vercel blob delete <url1> <url2> <url3> --rw-token "$BLOB_READ_WRITE_TOKEN"`. Comprobá que cada dirección da 404.
4. Borrá la fila: `DELETE FROM media WHERE id = '<id>';`. Para un evento: `DELETE FROM events WHERE id = '<id>';`
5. Marcá que hay cambios y publicá: `UPDATE site_state SET dirty = true, last_change_at = now();` y después Publicar cambios en el panel.

Una foto o video no se puede recuperar después de esto. Las copias que ya tenga el navegador de alguien o un buscador no se pueden borrar desde acá.

## 5 bis. Textos del sitio y vista previa

- **Dónde:** `/admin/textos` (por sección). Lo que se guarda es un borrador; sale al sitio al apretar **Publicar cambios**. Los textos se cambian en el editor en línea de cada sección (necesita JavaScript); **Deshacer** vuelve al valor de cuando se abrió la pantalla.
- **Ver cómo queda antes de publicar:** `/admin/vista-previa` (link "Ver cómo queda" en el panel, en cada sección de textos y tras guardar un evento o una foto). Muestra la home con los borradores, marcados "Borrador", y su barra ofrece "Sí, publicar", que lleva al paso 3 de la pantalla de publicar. Es solo para administradoras: sin sesión redirige al login.
- **Orden al desplegar esta versión:** aplicar la migración antes (`npm run db:migrate`). Sin la migración 004 el build falla con el mensaje "Falta la migración 004_site_texts". Si el rol de solo lectura se llama `visanvi_ro` la migración le da acceso a la vista nueva; si se creó con otro nombre: `GRANT SELECT ON v_public_texts TO <rol>;`.
- **Restaurar un texto a mano (Neon → SQL Editor):**
  - Ver qué cambió y quién: `SELECT at, actor, action, entity_id, detail FROM audit_log WHERE entity = 'site_text' ORDER BY id DESC LIMIT 50;` (`detail.from` y `detail.to` traen el texto anterior y el nuevo).
  - Volver un texto al original en el sitio: `UPDATE site_texts SET published = NULL, draft = NULL, has_draft = false WHERE key = 'hero.title';` y después `UPDATE site_state SET dirty = true, last_change_at = now();` y Publicar cambios.
  - Volver TODOS los textos al original: `UPDATE site_texts SET published = NULL, draft = NULL, has_draft = false;` (mismo paso de publicar).
  - Poner un texto anterior: `UPDATE site_texts SET published = to_jsonb('texto'::text), draft = NULL, has_draft = false WHERE key = '...';`
  - Recuperar un testimonio o pregunta borrado: está en `audit_log` con `action = 'text_item_remove'` (`detail.item`). Se vuelve a cargar desde `/admin/textos` (Agregar).
- **Si el build dice que el rol de solo lectura no tiene permiso sobre `v_public_texts`** (error 42501): falta el GRANT de la línea de arriba.
- **Textos y la actualización de las 3:** el cron reconstruye el sitio pero NO publica textos en borrador: esos salen solo con Publicar cambios (el panel sigue mostrando "hay cambios sin publicar" aunque el cron haya corrido).
- **Título y frase destacada** de la portada van de a par: "volver al original" y "deshacer" actúan sobre los dos, y si por algún motivo quedan incoherentes, Publicar cambios los deja en borrador y avisa en la pantalla de Portada.
- **Si un texto "no sale":** el build ignora, con un aviso en el log (`[textos] ...`), un valor que no cumple las reglas o que rompe el esquema del sitio, y deja el original. Buscá `[textos]` en el log del build.
- **Los mensajes de WhatsApp** (`whatsapp.messages`) y todo lo que no figura en `src/lib/editable-texts.ts` no se editan desde el panel.

## 6. Restaurar la base (Neon)

Sirve si se borró o se estropeó información. Neon guarda un historial que permite volver a un instante anterior; cuánto atrás depende del plan de Neon (revisalo en la consola antes de necesitarlo).

1. Neon → tu proyecto → Branches → **Restore** (o "Instant restore") → elegí el momento. Conviene restaurar sobre una rama nueva primero, mirar que los datos estén bien y recién después usarla (o copiar lo que haga falta).
2. Si el proyecto cambia de cadena de conexión, actualizá `DATABASE_URL` y `DATABASE_URL_RO` en Vercel y redesplegá.
3. **Cuidado con los archivos sueltos.** Las fotos subidas después del momento restaurado quedan sin fila, y la limpieza las toma por sueltas y las borra a los 7 días (tope de 100 por día, y no borra si serían más de la mitad de lo que hay en el store). Para evitarlo: poné `BLOB_PURGE_ORPHANS=0` en Vercel y redesplegá antes de restaurar, y quitalo cuando la galería esté en orden.
4. Las sesiones también vuelven al pasado: usá **Cerrar las sesiones de todas** si querés empezar limpio.
5. **Filas con archivos que ya no existen.** Si antes de restaurar la limpieza borró archivos (de la papelera, pasados los 30 días), al volver al pasado reaparecen filas de `media` cuyos archivos ya no están: se ven como imágenes rotas. Para encontrarlas, con la conexión de escritura:
   ```sh
   psql "$DATABASE_URL" -Atc "SELECT id, src FROM media WHERE status <> 'deleted'" | while IFS='|' read id src; do
     code=$(curl -s -o /dev/null -w '%{http_code}' -I "$src"); [ "$code" = 200 ] || echo "$id $code $src"; done
   ```
   Cada fila que imprime tiene un archivo que no responde 200 (miniaturas y portadas se revisan igual con `thumb_src` y `poster`). Borrala con `DELETE FROM media WHERE id = '<id>';`, ejecutá `UPDATE site_state SET dirty = true, last_change_at = now();` y publicá. O mandala a la papelera desde el panel y subí la foto de nuevo.

## 7. Si falla un build

- Vercel conserva el deploy anterior: **el sitio público no se cae**. Lo único que pasa es que los cambios nuevos no salen.
- Vercel → Deployments → el que dice Error → Logs. Causas habituales:
  - Falta `DATABASE_URL_RO` en producción (el build falla a propósito).
  - La base no responde o la contraseña cambió.
  - `SITE_STRICT=1` con un dominio que contiene `example.com`.
  - El código no pasa el typecheck o los tests (los corre el CI en GitHub antes de mergear).
- Una fila con datos inválidos (por ejemplo una foto sin descripción) no tumba el build: se descarta con un aviso en el log.
- El botón **Publicar cambios** no verifica que el build termine bien: dice "se actualiza en unos minutos". Si pasaron 10 minutos y no hay cambios, mirá Deployments.
- Para reintentar: Deployments → Redeploy, o apretá Publicar de nuevo (como máximo una vez cada 2 minutos).

## 8. Limpieza automática (cron)

Todos los días a las 3 de la mañana corre `/api/cron/daily`: reconstruye el sitio (así los eventos vencidos pasan a pasados) y borra lo que ya no sirve: eventos y fotos con más de 30 días en la papelera (con sus archivos), archivos sueltos de más de 7 días (con guardas: no corre con la galería vacía, no borra si serían más de la mitad del store, máximo 100 por día), sesiones vencidas, contadores de intentos, códigos de formulario y auditoría de más de un año.

El resultado de la última corrida se ve en `/admin/ajustes` ("Más opciones", al final del Inicio), sección **Limpieza automática**: fecha, qué se borró y errores. Si dice que no corre hace más de un día, mirá Vercel → Settings → Cron Jobs y los logs de `/api/cron/daily`.

Para correrla a mano: `curl -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/cron/daily` (respeta el límite de 2 minutos entre publicaciones).

## 9. Probar el panel en local

1. `npm ci` y copiá `.env.example` a `.env`.
2. En Neon creá una **rama de desarrollo** (no uses la de producción) y cargá su `DATABASE_URL`. Aplicá las migraciones: `npm run db:migrate`.
3. Creá un cliente OAuth de Google con redirect `http://localhost:4321/api/auth/callback` y cargá `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, tu correo en `ADMIN_EMAILS` y cualquier valor en `RATE_LIMIT_SECRET`.
4. `npm run dev` y abrí `http://localhost:4321/admin`. En local las cookies se llaman `session` y `oauth` y no llevan `Secure`.
5. Para subir fotos hace falta un store de Blob de prueba y su token en `BLOB_READ_WRITE_TOKEN`. Sin él, el panel dice "Subida no configurada".
6. Sin `DATABASE_URL_RO` el sitio público usa los JSON de `src/content/data/`.
7. En `npm run dev` la CSP del panel permite estilos inline (`style-src 'unsafe-inline'`) porque el servidor de desarrollo los necesita; es la única diferencia y solo existe ahí (el middleware la activa únicamente con `import.meta.env.DEV` y sin ninguna señal de producción, y un test lo verifica). Los scripts siguen limitados a archivos propios; no se probó que el desarrollo funcione sin avisos. La CSP real se juzga con `npm run build`, mirando en un navegador real con la consola abierta si aparecen mensajes que empiecen con "Refused to".

Las pruebas automáticas (`npm test`) no necesitan nada de esto: usan una base en memoria.

## 10. Cabeceras de seguridad

- Todo el sitio: `Strict-Transport-Security` (1 año, sin subdominios), `X-Content-Type-Options: nosniff` y una `Permissions-Policy` sin cámara, micrófono ni ubicación. Están en `vercel.json`.
- Sitio público: `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` y una CSP mínima (`frame-ancestors 'none'`).
- Vista previa (`/admin/vista-previa?desde=<origen>`): el "← Volver" sale de la lista blanca de `src/lib/back-targets.ts` (un origen desconocido vuelve al Inicio; no es un error). Si alguien dice que "Volver" la lleva a otro lado, mirá el `?desde=` de la dirección. La barra de arriba ("Volver" y "Publicar") es fija en todos los tamaños.
- Vista previa (`/admin/vista-previa`): misma CSP estricta que el resto del panel (no hay excepción). Si el navegador avisa de un bloqueo ahí, es un `style=` o un script inline nuevo en `HomePage`, `EventCard` o `GalleryGrid`: `npm run smoke` lo detecta.
- Panel y API: las pone `src/lib/security-headers.ts` en cada respuesta (`vercel.json` repite solo las que no se contradicen). Incluye una CSP estricta: scripts y estilos solo propios, sin `unsafe-inline` (salvo estilos en `npm run dev`, ver sección 9), y conexiones solo a nuestro dominio y a `https://vercel.com` (la subida a Blob). `Referrer-Policy: same-origin`: no pasar a `no-referrer`, porque los formularios dejarían de mandar `Origin` y el panel los rechazaría.
- Si algo del panel deja de funcionar tras un cambio, abrí la consola del navegador: una violación de CSP dice qué directiva y qué dirección bloqueó. Se ajusta en `src/lib/security-headers.ts` (hay tests que fijan el formato).
- Para mirarlas en producción: `curl -sI https://<dominio>/` y `curl -sI https://<dominio>/admin`.

## 11. Checklist de salida a producción

Antes de dar el sitio por publicado:

- [ ] **Plan de Vercel.** Hobby es solo para uso no comercial. Un negocio necesita el plan Pro. Resolverlo antes de publicar.
- [ ] **Dominio** agregado en Vercel y apuntado; `SITE_URL` con ese dominio y `SITE_STRICT=1` en Producción.
- [ ] **Base:** proyecto Neon de producción; `npm run db:migrate` con su `DATABASE_URL` aplicó las migraciones `001` a `004`; el rol `visanvi_ro` existe y tiene `SELECT` en las tres vistas (`v_public_events`, `v_public_media` y `v_public_texts`).
- [ ] **Variables** de la tabla de arriba cargadas en **Producción**, cada una con su valor real (sin copiar las de pruebas).
- [ ] **Google OAuth:** redirect `https://<dominio>/api/auth/callback` autorizado; pantalla de consentimiento publicada (o las administradoras como usuarias de prueba).
- [ ] **Blob:** un store **por entorno** (producción separado de pruebas), público, y su token en la variable.
- [ ] **Deploy hook** creado para `main` y su dirección en `DEPLOY_HOOK_URL`.
- [ ] **Cron:** `CRON_SECRET` cargada; Vercel → Settings → Cron Jobs lista `/api/cron/daily`. Probar una corrida a mano y ver el resultado en `/admin`.
- [ ] **Contenido real:** cargar fotos, videos y testimonios reales y revisar los textos `[Editar]` (ver [contenido.md](contenido.md)). En producción (`VERCEL_ENV=production`) o con `HIDE_MOCKS=1` el sitio público ya no muestra los ejemplos (`mock`) ni las respuestas `[Editar]`: las secciones vacías se ocultan o muestran un estado vacío (galería con enlace a Instagram, agenda con "Avisame del próximo taller"). En preview y desarrollo se siguen viendo. `SITE_STRICT=1 npm run smoke` falla si el HTML de un build que no los oculta los contiene.
- [ ] **Prueba de punta a punta** con una administradora real: entrar, crear un evento en borrador, publicarlo, subir una foto desde el celular, publicar, ver el cambio en el sitio, borrarlos y restaurarlos, y **Cerrar las sesiones de todas**.
- [ ] **Cabeceras** (sección 10) y consola del navegador sin violaciones de CSP en cada página del panel, con sesión iniciada.
- [ ] Probar una subida real de foto y de video en producción: la CSP y el store solo se pueden comprobar ahí.
- [ ] **Privacidad:** leer la política (`/es/privacidad`) y confirmar que dice lo que de verdad pasa.

## 9. Ayuda y vocabulario del panel (para quien lo mantiene)

- **Botón de ayuda:** todas las pantallas del panel (salvo la vista previa y la propia pantalla Ayuda) tienen un botón flotante "Ayuda", abajo a la derecha; en el editor de textos va dentro de su barra de abajo. Abre un cartel con tres mensajes, "Guías paso a paso", "Agregar a la pantalla de inicio" y "Escribinos por WhatsApp", que abre `wa.me` con el número de `ADMIN_HELP_WHATSAPP` y el mensaje "Hola, necesito ayuda con el panel. Estoy en: <pantalla>". Sin la variable el cartel muestra "Si necesitás ayuda, avisale a quien te armó la página.". Sin JavaScript el botón lleva a /admin/ayuda. Cambiar el número: editar la variable en Vercel y redesplegar.
- **Nombres que ven las usuarias:** Inicio, Cambiar un texto, Fotos y videos, Talleres y ferias, Ver cómo queda, Publicar en la página, "Sacar de la página" (se recupera durante 30 días). En el código y en esta guía siguen los nombres internos (borrador, papelera, estado).
- **Qué no sale en pantalla:** un test (`tests/admin-ux.test.ts`) falla si el panel muestra palabras técnicas (borrador, estado, papelera, caracteres, token, Vercel, deploy, base de datos, mp4, webm, px, slug, rev). Los mensajes de configuración faltante dicen "Avisale a quien te armó la página".
- **Pantalla "Más opciones" (`/admin/ajustes`):** limpieza automática y cierre de sesiones. Está al final del Inicio, junto a "Cerrar sesión".

## 10. Publicar en 3 pasos, un texto por pantalla y saludo (tanda 2A)

- **Publicar** (desde la tanda 2C no hay paso de revisar): "Publicar en la página" abre un cartel de confirmación con lo que cambió; sin JavaScript lleva a `/admin/publicar` (una sola página con la misma confirmación). Los enlaces viejos `/admin/publicar/mirar` y `/confirmar` redirigen ahí. El resultado se muestra en `/admin/publicar/listo` con lenguaje simple: listo, "Ya publicaste hace un momento" (cooldown de 2 minutos), "Todavía no se puede publicar" (falta `DEPLOY_HOOK_URL`) o "No pudimos publicar ahora" (el hook falló; en `audit_log` queda `publish_failed` con el motivo). Un doble toque no publica dos veces (token de un solo uso; el cron borra los viejos).
- **Textos:** se editan en el editor en línea de `/admin/textos/<seccion>` (las direcciones viejas `/admin/textos/<seccion>/<campo>` redirigen ahí). El título de la portada y su palabra en verde se guardan juntos. Lo que reemplaza un texto queda en `audit_log` (`from` y `to`), como siempre.
- **Saludo por nombre:** variable `ADMIN_NAMES` en Vercel, formato `correo:Nombre,correo2:Nombre2`. Requiere un redeploy para tomar cambios. Si un nombre no aparece, revisá que el correo sea el mismo que en `ADMIN_EMAILS` y que el nombre use solo letras, espacios, apóstrofe, punto o guion (hasta 40 letras).

## Notas de la tanda 2B (para quien mantiene el panel)

- **Talleres, ferias y fotos nuevos se muestran por defecto.** Ya no hace falta "pasarlos a publicados": se ven en la página en la próxima publicación. Para esconder uno, "No mostrar por ahora" o "Sacar de la página" desde la lista.
- **Primera vez.** El Inicio abre solo el cartel de ayuda hasta que se toca "Entendido": se recuerda con una cookie del navegador (`__Host-welcome`); si alguien cambia de celular lo vuelve a ver. Después se abre siempre con el botón "Ayuda".
- **Recordatorio de cambios sin publicar.** Aparece en el inicio pasadas 24 horas del último cambio guardado. No publica nada solo.
- **Video del iPhone (.mov).** Se rechaza a propósito; el aviso explica cómo grabarlo "Más compatible" y ofrece el WhatsApp de ayuda (`ADMIN_HELP_WHATSAPP`).
- **Pendiente de probar en un celular real:** que "Sacar una foto ahora" abra la cámara con la cabecera `Permissions-Policy: camera=()` (no debería afectarla) en Android Chrome y iPhone Safari, y agregar el panel a la pantalla de inicio.

## Notas de la tanda 2C (editor en línea y publicar con cartel)

- **Cambiar textos:** al elegir una parte (por ejemplo Portada) se ve esa parte de la página y se toca el texto que se quiere cambiar. Cada texto se guarda solo al tocar "Listo" (ver "Guardado solo" más abajo); si un texto no es válido no se guarda y el cuadro marca cuál. Ya no hay formulario por texto: el editor en línea es el único camino (si el navegador tiene JavaScript apagado, la sección se ve pero no se puede cambiar).
- **Después de guardar** se vuelve a la misma sección con un aviso corto (se cierra con "Cerrar"). "Ver cómo queda" y "Publicar" están siempre en la barra de arriba; "Publicar" se ve apagado si no hay nada para publicar y con un punto si hay cambios.
- **Auditoría:** cada texto guardado deja su línea `text_update` en `audit_log` (`from` y `to`), igual que antes, aunque se guarden varios a la vez.
- **Si algo falla al guardar varios** (pantalla vieja, dos personas a la vez): se muestra el aviso por texto y lo escrito queda en pantalla. No se pierde nada ya guardado.

## Guardado solo en el editor de textos (tanda 4)

Lo que ven las usuarias: "Lo que cambiás queda guardado solo. Tus clientas lo ven recién cuando tocás Publicar."

- **No hay botón Guardar en los textos.** Cada cuadro de edición tiene "Listo" y eso guarda ese texto como borrador (todavía no se ve en la página). También guarda al tocar otro texto, con Enter (textos de una línea), al tocar "Ver cómo queda" o "Publicar" y al salir de la pantalla. Escape cancela y descarta ese cambio. La barra de abajo cuenta cómo va: "Guardando…", "Guardado. Tus clientas lo ven cuando tocás Publicar.", "Sin internet: lo guardamos apenas vuelva".
- **"Ver cómo queda" y "Publicar"** esperan a que termine de guardarse lo escrito (hasta unos 8 segundos) y recién ahí navegan. Si no se pudo guardar (sin internet), no navegan y la barra lo dice. Si ya se guardó algo en la visita, "Publicar" lleva a la página completa `/admin/publicar` (que lee lo guardado en ese momento) en lugar del cartel armado al abrir la pantalla.
- **Sin internet:** lo escrito se guarda en el celular (sessionStorage, por pantalla) y se manda apenas vuelve la conexión o a los pocos segundos (espera cada vez más larga, hasta 30 segundos). Si se cierra la pestaña antes, al volver a abrir la misma pantalla se recupera con el aviso "Recuperamos lo que escribiste." (sessionStorage dura mientras la pestaña esté abierta; no cubre cerrar el navegador).
- **Sesión vencida:** la barra dice "Tu sesión se cerró. Lo que escribiste queda en este celular: tocá Entrar de nuevo." con el botón a `/api/auth/login`. Al volver a la pantalla con la sesión nueva, lo escrito se recupera y se guarda.
- **Dos personas a la vez:** si otra persona cambió ese texto, se avisa junto al texto "Otra persona cambió este texto. Mirá lo último que hay." con el botón "Traer lo último". Lo escrito no se pisa ni se pierde hasta que se elige.
- **Deshacer el último cambio** (botón de la barra): vuelve a guardar el valor anterior de lo último que se cambió en esta visita, también si ya estaba guardado; se puede repetir hacia atrás.
- **Volver a como está en la página** (al final de cada sección, con confirmación): los textos sueltos de esa parte vuelven a lo publicado (o al original) de una vez, con el título y la palabra en verde juntos. Deja `text_discard` en `audit_log` con el valor anterior y marca cambios para publicar.
- **Clientes y Preguntas:** la lista sigue con su "Guardar" por mensaje o pregunta (único guardado de la lista); el aviso "Listo, guardaste…" ahora aparece dentro del mensaje o la pregunta guardada.
- **Si algo parece raro:** mirar `audit_log` (`text_update`, `text_discard`). Un reintento por corte de red no duplica nada: si el texto ya estaba guardado igual, el servidor responde que está bien. Más de 60 guardados por minuto por sesión devuelven 429 (el editor espera y reintenta).
