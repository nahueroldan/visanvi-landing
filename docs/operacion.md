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
| `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` | Credenciales del inicio de sesión con Google | Google Cloud Console → APIs y servicios → Credenciales → ID de cliente OAuth (aplicación web) | Sí |
| `RATE_LIMIT_SECRET` | Secreto para contar intentos por IP sin guardar la IP | Lo generás: `openssl rand -hex 32` | Sí en producción: sin él el login responde 503 |
| `DEPLOY_HOOK_URL` | Dirección que dispara un deploy (botón Publicar y cron) | Vercel → Settings → Git → Deploy Hooks (rama `main`) | Sí, para publicar |
| `CRON_SECRET` | Clave del cron diario | La generás: `openssl rand -hex 32`. Vercel la manda sola al cron | Sí: sin ella el cron responde 503 |
| `BLOB_READ_WRITE_TOKEN` | Token del almacenamiento de fotos y videos | Vercel → Storage → tu store de Blob (público) → conectar al proyecto | Sí, para subir archivos |
| `BLOB_PUBLIC_BASE_URL` | Solo si el store usa otro dominio para sus URLs | Dominio propio del store, con `https://` y sin ruta | No |
| `BLOB_PURGE_ORPHANS` | `1` activa la purga de archivos sueltos fuera de producción; `0` la apaga también en producción | La definís vos | No |

Notas:

- **Rol de solo lectura.** En Neon, creá un rol llamado `visanvi_ro` (Neon → Roles y bases). Si lo creás después de aplicar las migraciones, dale permiso a mano en el editor SQL: `GRANT SELECT ON v_public_events, v_public_media TO visanvi_ro;`. El rol solo ve lo publicado.
- **Redirect de Google.** En el cliente OAuth, autorizá `https://<dominio>/api/auth/callback` y, para probar en local, `http://localhost:4321/api/auth/callback`. Pantalla de consentimiento en modo "Externo" o "Interno" según la cuenta; con la app en modo "Prueba", agregá a cada administradora como usuaria de prueba.
- **Un valor por entorno.** Producción, Preview y Development tienen variables separadas. Usá una base y un store de Blob distintos para Preview y Development: así un experimento no toca los datos reales (ver el checklist de salida).

## 2. Alta y baja de una administradora

1. Vercel → Settings → Environment Variables → `ADMIN_EMAILS`.
2. Agregá o quitá el correo (el mismo que usa en Google, separados por coma, sin espacios importantes: se comparan en minúsculas).
3. Redesplegá (Deployments → los tres puntos del último → Redeploy).
4. **Alta:** la persona entra a `/admin` y elige su cuenta de Google.
5. **Baja:** desde el siguiente pedido después del deploy, esa persona pierde el acceso y sus sesiones se borran solas. Si necesitás cortarla ya, antes de redesplegar usá **Cerrar las sesiones de todas** (sección siguiente).

El panel tiene pensadas 3 personas. No hay otro modo de agregar usuarias: no hay registro.

## 3. Se perdió un celular (o una computadora)

1. Entrá al panel desde otro dispositivo y apretá **Cerrar las sesiones de todas** (en `/admin`, sección Sesiones). Confirmá. Se cierran las sesiones de todas las personas; cada una vuelve a entrar con Google. No se borra ningún dato.
2. Desde el dispositivo de confianza, en la cuenta de Google de esa persona: myaccount.google.com → Seguridad → Tus dispositivos → cerrar sesión en el equipo perdido, y cambiar la contraseña.
3. Si nadie puede entrar al panel: en Neon → SQL Editor, ejecutá `DELETE FROM sessions;`. Es instantáneo. Y, si hace falta, quitá el correo de `ADMIN_EMAILS` y redesplegá.
4. Revisá qué se hizo: `SELECT at, actor, action, entity, entity_id FROM audit_log ORDER BY at DESC LIMIT 50;`. Si ves algo raro, restaurá desde la papelera o la base (secciones 5 y 6).

"Cerrar todas mis sesiones" cierra solo las de quien lo aprieta, en todos sus dispositivos. Para un celular perdido usá el de todas.

## 4. Rotar secretos

Siempre: cambiar el valor en Vercel y **redesplegar**. Si se filtró algo, además cerrá las sesiones de todas.

| Secreto | Cómo se rota | Qué se nota |
|---|---|---|
| `RATE_LIMIT_SECRET` | Generá uno nuevo (`openssl rand -hex 32`) y reemplazalo | Se reinician los contadores de intentos. Nada más |
| `CRON_SECRET` | Generá uno nuevo y reemplazalo | Vercel manda el nuevo desde el siguiente deploy. Hasta entonces el cron puede dar 401 |
| `DEPLOY_HOOK_URL` | Vercel → Git → Deploy Hooks: borrá el hook, creá otro y pegá su dirección | Hasta redesplegar, "Publicar cambios" avisa que no pudo |
| `BLOB_READ_WRITE_TOKEN` | Vercel → Storage → tu store → regenerá el token y actualizá la variable | Si cambia el store, las URLs viejas son de otro dominio: usá `BLOB_PUBLIC_BASE_URL` o revisá antes con el desarrollador |
| `GOOGLE_CLIENT_SECRET` | Google Cloud Console → Credenciales → tu cliente → crear un secreto nuevo, actualizar la variable, y recién después desactivar el viejo | Si se corta en el medio, el login da error hasta redesplegar |
| Contraseña de la base | Neon → Roles → restablecer contraseña; actualizá `DATABASE_URL` y `DATABASE_URL_RO` | El sitio y el panel fallan hasta redesplegar |

## 5. Restaurar un evento o una foto borrada

- **Hasta 30 días después de borrarlo:** `/admin/eventos` o `/admin/galeria` → Papelera → **Restaurar**. Vuelve como borrador: revisalo, marcá como publicado y apretá Publicar cambios.
- **Pasados los 30 días:** la fila y los archivos se borran para siempre en la limpieza de las 3 de la mañana. Los archivos de Blob no tienen papelera. Un evento o los datos de una foto se pueden recuperar desde la base (sección 6); la foto en sí, no: hay que volver a subirla.

## 6. Restaurar la base (Neon)

Sirve si se borró o se estropeó información. Neon guarda un historial que permite volver a un instante anterior; cuánto atrás depende del plan de Neon (revisalo en la consola antes de necesitarlo).

1. Neon → tu proyecto → Branches → **Restore** (o "Instant restore") → elegí el momento. Conviene restaurar sobre una rama nueva primero, mirar que los datos estén bien y recién después usarla (o copiar lo que haga falta).
2. Si el proyecto cambia de cadena de conexión, actualizá `DATABASE_URL` y `DATABASE_URL_RO` en Vercel y redesplegá.
3. **Cuidado con los archivos sueltos.** Las fotos subidas después del momento restaurado quedan sin fila, y la limpieza las toma por sueltas y las borra a los 7 días (tope de 100 por día, y no borra si serían más de la mitad de lo que hay en el store). Para evitarlo: poné `BLOB_PURGE_ORPHANS=0` en Vercel y redesplegá antes de restaurar, y quitalo cuando la galería esté en orden.
4. Las sesiones también vuelven al pasado: usá **Cerrar las sesiones de todas** si querés empezar limpio.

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

El resultado de la última corrida se ve en `/admin`, sección **Limpieza automática**: fecha, qué se borró y errores. Si dice que no corre hace más de un día, mirá Vercel → Settings → Cron Jobs y los logs de `/api/cron/daily`.

Para correrla a mano: `curl -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/cron/daily` (respeta el límite de 2 minutos entre publicaciones).

## 9. Probar el panel en local

1. `npm ci` y copiá `.env.example` a `.env`.
2. En Neon creá una **rama de desarrollo** (no uses la de producción) y cargá su `DATABASE_URL`. Aplicá las migraciones: `npm run db:migrate`.
3. Creá un cliente OAuth de Google con redirect `http://localhost:4321/api/auth/callback` y cargá `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, tu correo en `ADMIN_EMAILS` y cualquier valor en `RATE_LIMIT_SECRET`.
4. `npm run dev` y abrí `http://localhost:4321/admin`. En local las cookies se llaman `session` y `oauth` y no llevan `Secure`.
5. Para subir fotos hace falta un store de Blob de prueba y su token en `BLOB_READ_WRITE_TOKEN`. Sin él, el panel dice "Subida no configurada".
6. Sin `DATABASE_URL_RO` el sitio público usa los JSON de `src/content/data/`.
7. La CSP del panel no se puede juzgar con `npm run dev` (el servidor de desarrollo puede agregar scripts propios que una CSP estricta rechaza; no se probó). Para verla, hacé `npm run build` y revisá en un navegador real con la consola abierta, buscando mensajes que empiecen con "Refused to".

Las pruebas automáticas (`npm test`) no necesitan nada de esto: usan una base en memoria.

## 10. Cabeceras de seguridad

- Todo el sitio: `Strict-Transport-Security` (1 año, sin subdominios), `X-Content-Type-Options: nosniff` y una `Permissions-Policy` sin cámara, micrófono ni ubicación. Están en `vercel.json`.
- Sitio público: `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` y una CSP mínima (`frame-ancestors 'none'`).
- Panel y API: las pone `src/lib/security-headers.ts` en cada respuesta (`vercel.json` repite solo las que no se contradicen). Incluye una CSP estricta: scripts y estilos solo propios, sin `unsafe-inline`, y conexiones solo a nuestro dominio y a `https://vercel.com` (la subida a Blob). `Referrer-Policy: same-origin`: no pasar a `no-referrer`, porque los formularios dejarían de mandar `Origin` y el panel los rechazaría.
- Si algo del panel deja de funcionar tras un cambio, abrí la consola del navegador: una violación de CSP dice qué directiva y qué dirección bloqueó. Se ajusta en `src/lib/security-headers.ts` (hay tests que fijan el formato).
- Para mirarlas en producción: `curl -sI https://<dominio>/` y `curl -sI https://<dominio>/admin`.

## 11. Checklist de salida a producción

Antes de dar el sitio por publicado:

- [ ] **Plan de Vercel.** Hobby es solo para uso no comercial. Un negocio necesita el plan Pro. Resolverlo antes de publicar.
- [ ] **Dominio** agregado en Vercel y apuntado; `SITE_URL` con ese dominio y `SITE_STRICT=1` en Producción.
- [ ] **Base:** proyecto Neon de producción; `npm run db:migrate` con su `DATABASE_URL` aplicó las migraciones `001`, `002` y `003`; el rol `visanvi_ro` existe y tiene `SELECT` en las vistas.
- [ ] **Variables** de la tabla de arriba cargadas en **Producción**, cada una con su valor real (sin copiar las de pruebas).
- [ ] **Google OAuth:** redirect `https://<dominio>/api/auth/callback` autorizado; pantalla de consentimiento publicada (o las administradoras como usuarias de prueba).
- [ ] **Blob:** un store **por entorno** (producción separado de pruebas), público, y su token en la variable.
- [ ] **Deploy hook** creado para `main` y su dirección en `DEPLOY_HOOK_URL`.
- [ ] **Cron:** `CRON_SECRET` cargada; Vercel → Settings → Cron Jobs lista `/api/cron/daily`. Probar una corrida a mano y ver el resultado en `/admin`.
- [ ] **Contenido real:** reemplazar los ejemplos (`mock`) de fotos, videos y testimonios y los textos `[Editar]` (ver [contenido.md](contenido.md)). `SITE_STRICT=1 npm run smoke` falla si queda alguno.
- [ ] **Prueba de punta a punta** con una administradora real: entrar, crear un evento en borrador, publicarlo, subir una foto desde el celular, publicar, ver el cambio en el sitio, borrarlos y restaurarlos, y **Cerrar las sesiones de todas**.
- [ ] **Cabeceras** (sección 10) y consola del navegador sin violaciones de CSP en cada página del panel, con sesión iniciada.
- [ ] Probar una subida real de foto y de video en producción: la CSP y el store solo se pueden comprobar ahí.
- [ ] **Privacidad:** leer la política (`/es/privacidad`) y confirmar que dice lo que de verdad pasa.
