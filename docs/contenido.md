# Cómo editar el contenido

Todo el contenido vive en archivos JSON con esquema Zod (`src/lib/schemas.ts`). Si falta un campo o tiene un formato inválido, el build falla con el motivo. No hay nada de contenido escrito a mano en los `.astro`.

| Qué | Archivo |
|---|---|
| Textos del sitio (solo español) | `src/content/site/es.json` |
| Talleres y ferias | `src/content/data/events.json` |
| Galería de fotos y videos | `src/content/data/gallery.json` |

Estos formatos están pensados para que un panel admin los pueda leer y escribir tal cual: son arrays de objetos con `id` único.

## Eventos (`events.json`)

Array de objetos con `id` único (un id repetido falla la validación):

```json
{
  "id": "taller-kokedamas-navidad-2026",
  "type": "taller",
  "title": "Taller de Kokedamas · Edición navideña",
  "subtitle": "Cierre de talleres 2026",
  "date": "2026-12-19",
  "time": "18:30",
  "place": "En el espacio de Carezza Cerámica, José C. Paz",
  "description": "Texto corto opcional.",
  "cta": "Reservá tu cupo",
  "whatsappMessage": "Mensaje precargado opcional",
  "mock": false
}
```

| Campo | Obligatorio | Detalle |
|---|---|---|
| `id` | sí | Único. Minúsculas, números y guiones. |
| `type` | sí | `taller` o `feria`. |
| `title` | sí | Título que se ve en la tarjeta. |
| `subtitle` | no | Línea manuscrita debajo del título. |
| `date` | sí | `YYYY-MM-DD`, día del evento en hora de Argentina. |
| `time` | sí | `HH:MM` en 24 hs. |
| `place` | sí | Lugar tal como se muestra. |
| `description` | no | Una o dos frases. |
| `cta` | no | Texto del botón. Si falta: "Reservá tu cupo" (taller) o "Consultanos por WhatsApp" (feria), definidos en `site.events.cta`. |
| `whatsappMessage` | no | Mensaje precargado. Si falta se arma con `site.whatsapp.messages.event` (`{title}` y `{date}`). |
| `mock` | no | `true` marca un dato de ejemplo: se muestra con la etiqueta "Ejemplo". Por defecto `false`. |

**Eventos pasados.** No se muestran. Al construir el sitio se descartan los eventos con `date` anterior a hoy (hora de Argentina; el día del evento todavía se ve) y se ordenan por fecha y hora. Además, cada tarjeta lleva `data-date` y un script mínimo en el navegador oculta los que vencieron después del build y recalcula el destacado del inicio, así que no hace falta reconstruir el sitio cada día. Sin JavaScript se ve lo que estaba vigente al construir. Sin eventos vigentes, "Talleres y ferias" muestra el mensaje `site.events.empty` con el botón "Avisame del próximo taller", y el inicio muestra ese mismo botón en lugar de la tarjeta del próximo taller. El script del navegador también activa estos avisos si oculta el último evento vigente.

**Destacado del inicio.** Es el primer evento vigente que no sea `mock`. La etiqueta depende del `type` ("Próximo taller" o "Próxima feria", en `site.hero.nextLabel`).

## Textos que se cambian desde el panel

Algunos textos de `es.json` se pueden cambiar sin tocar código desde `/admin/textos` (portada, "Qué hacemos", talleres y ferias, galería, clientes con sus testimonios, "Cómo encargar", preguntas frecuentes y contacto). La lista exacta, con sus límites de largo, está en `src/lib/editable-texts.ts`; el valor que figura en `es.json` es el "texto original" al que se vuelve con "Volver al texto original".

- Lo editado en el panel queda como borrador hasta apretar Publicar cambios, y al construir se superpone a `es.json`. Cambiar el original en `es.json` no se nota mientras haya un texto publicado desde el panel para esa clave.
- No se editan desde el panel: marca, teléfonos, enlaces, `whatsapp.messages`, SEO, privacidad y navegación; siguen en `es.json`.
- Un testimonio editado en el panel deja de ser "ejemplo" y se muestra en producción; los originales de ejemplo y las respuestas con `[Editar]` siguen sin mostrarse en producción hasta que se reemplacen o se saque la marca.
- Para agregar un campo editable: sumarlo a `TEXT_FIELDS` (con etiqueta, tipo y largo máximo). Un test comprueba que el valor original cumple su propio límite.

## Textos de arranque de WhatsApp

Cada botón de WhatsApp tiene su propio texto de arranque, distinto de los demás, para poder medir de dónde llega cada consulta (ver `docs/medicion.md`). Están todos juntos en `whatsapp.messages` de `es.json`: `header`, `hero`, `macetas`, `kokedamas`, `arreglos`, `souvenirs`, `order`, `contact`, `event` (lleva `{title}` y `{date}`), `waitlistHero` y `waitlistEvents`. El esquema exige que sean distintos entre sí y de 140 caracteres como máximo; si no, el build falla. Si cambiás un texto, actualizá la tabla de `docs/medicion.md`.

Los links de WhatsApp se arman con `src/lib/whatsapp.ts` (`waLink(telefono, mensaje)`), con el número del contacto principal (`site.contact.whatsapp[0]`) y el mensaje codificado.

## Galería (`gallery.json`)

```json
{
  "id": "video-taller",
  "type": "video",
  "category": "taller",
  "src": "/mock/video-taller.mp4",
  "poster": "/mock/video-taller.svg",
  "alt": "Descripción real de lo que se ve",
  "caption": "Texto corto opcional",
  "order": 4,
  "mock": true
}
```

| Campo | Obligatorio | Detalle |
|---|---|---|
| `id` | sí | Único. Minúsculas, números y guiones. |
| `type` | sí | `image` o `video`. |
| `category` | sí | `taller`, `macetas`, `kokedamas` o `ferias`. Alimenta los filtros. |
| `src` | sí | Ruta dentro de `public/` que empieza con `/` (no `//`) o URL `https://`; cualquier otra cosa falla el build. Para `video`, el archivo de video. |
| `poster` | solo `video` | Imagen que se ve antes de reproducir. Un video sin `poster` falla el build. |
| `alt` | sí | Texto alternativo real (qué se ve). En videos describe el video. |
| `caption` | no | Epígrafe que se ve en el lightbox. |
| `order` | no | Posición en la grilla (menor primero). A igual orden, por `id`. |
| `mock` | no | `true`: material de ejemplo, se muestra con la etiqueta "Ejemplo". |

El lightbox usa `<dialog>` nativo: se cierra con Escape, con la X o tocando afuera, navega con las flechas y los botones, y devuelve el foco a la miniatura. Un ítem `video` con `mock: true` muestra el póster con la nota "Acá va a ir el video real"; con `mock: false` reproduce `src` con controles.

## Qué se ve en producción y qué no

En producción (`VERCEL_ENV=production`) o con `HIDE_MOCKS=1` el sitio público no muestra material de ejemplo (lógica en `src/lib/visibility.ts`). En desarrollo, preview y CI se sigue viendo para poder trabajar el diseño.

| Qué | Se oculta si | Si queda vacío |
|---|---|---|
| Eventos | `mock: true` | Estado vacío con botón "Avisame del próximo taller" |
| Galería | `mock: true` | Mensaje "Muy pronto vas a ver acá nuestras fotos" con enlace a Instagram, sin filtros |
| Testimonios (`clients.items`) | `mock: true` | Se oculta la sección y su enlace del menú |
| Preguntas (`faq.items`) | La respuesta empieza con `[Editar]` | Se oculta la sección y su enlace del menú |

Nada se borra de los datos: cuando cargues contenido real (sin `mock` y sin `[Editar]`), aparece solo en el próximo build. Con `HIDE_MOCKS=1` se puede probar localmente cómo queda.

## Cosas de ejemplo que hay que reemplazar

**Guardia de producción.** Con `SITE_STRICT=1` (el build de producción), `npm run smoke` falla si el sitio todavía contiene `[Editar]` o algo marcado como ejemplo (`mock`): galería, feria, testimonios. Así no se publica con material de muestra. Sin `SITE_STRICT` (desarrollo y CI) esos ejemplos están permitidos. La guardia mira el HTML construido: un build que no oculta ejemplos (no producción) con `SITE_STRICT=1` sigue fallando; con `HIDE_MOCKS=1` pasa porque los ejemplos no salen.

Hoy no hay material real. Todo lo siguiente está marcado `mock: true` y se ve con la etiqueta "Ejemplo" en el sitio. Para pasarlo a producción:

1. **Galería (9 ítems).** Las ilustraciones de `public/mock/*.svg` son dibujos propios, no fotos. Reemplazar cada ítem de `gallery.json` por fotos reales (WebP, vertical 4:5 recomendado) en `public/`, con su `alt` real y `mock: false`. Para los 2 videos: subir el archivo de video (MP4 liviano), apuntar `src` y `poster` a archivos reales y poner `mock: false`. Cuando no quede ningún `mock`, desaparece solo el cartel "Por ahora son ilustraciones de ejemplo" (`site.gallery.mockNote`).
2. **Feria de ejemplo** (`feria-de-ejemplo` en `events.json`): reemplazar fecha, lugar y descripción por una feria real, o borrarla.
3. **Testimonios** (`clients.items` en `es.json`, 3 con `mock: true`): reemplazar por mensajes reales de clientes y quitar el `mock`.
4. **Preguntas frecuentes** (`faq.items` en `es.json`): los textos llevan `[Editar]` al principio porque no había datos de envíos, personalización, talleres y pagos. Revisarlos, corregirlos y borrar el `[Editar]`.
5. Borrar `public/mock/` cuando ya nada lo use.

## Otros datos de marca

- Números de WhatsApp, Instagram y ubicación: `contact` y `brand` en `es.json`. No hay email.
- Colores y tipografías: `src/styles/global.css` (bloque `@theme`).
- Logo: `public/logo.webp` (302x302 px). En pantallas de alta densidad se ve algo blando a tamaño completo; mejorarlo requiere un archivo de origen más grande (hoy no hay). El diseño ya lo muestra más chico en móvil.
- Miniaturas de galería: cada ítem tiene una sola miniatura (`thumb`) y la imagen grande (`src`) sin ancho propio, así que no se usa `srcset`; la grilla ya muestra la miniatura con sus dimensiones reales y carga diferida. Si en el futuro hay variantes con ancho conocido, se puede sumar `srcset`/`sizes` en `Gallery.astro`.
- Logo: `public/logo.webp`. Favicon: `public/favicon.svg`, `favicon.ico` y `apple-touch-icon.png`. Imagen para redes: `npm run og`.
