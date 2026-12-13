// Smoke test del build: corre después de `npm run build` y revisa dist/.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPanelBuild, loadPanelBuild } from './panel-csp-check.mjs';

const errors = [];
const json = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const site = json('src/content/site/es.json');
// Con HIDE_MOCKS=1 o VERCEL_ENV=production el sitio no muestra ejemplos (src/lib/visibility.ts): se espera lo mismo que el build
const hide = process.env.HIDE_MOCKS === '1' || process.env.VERCEL_ENV === 'production';
const real = (list) => (hide ? list.filter((i) => !i.mock) : list);
const events = real(json('src/content/data/events.json'));
const gallery = real(json('src/content/data/gallery.json'));
const testimonials = real(site.clients.items);
const faq = hide ? site.faq.items.filter((f) => !f.a.trimStart().startsWith('[Editar]')) : site.faq.items;
const check = (cond, msg) => { if (!cond) errors.push(msg); };
// Con rutas SSR (/admin, /api) Astro separa la salida en dist/client (estático) y dist/server.
const root = existsSync(new URL('../dist/client/', import.meta.url)) ? 'dist/client' : 'dist';
const has = (p) => existsSync(new URL(`../${root}/${p}`, import.meta.url));
const read = (p) => readFileSync(new URL(`../${root}/${p}`, import.meta.url), 'utf8');
const strict = process.env.SITE_STRICT === '1';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const pages = ['es/index.html', 'es/privacidad/index.html'];

// Accesibilidad y estabilidad de TODO el HTML público (no solo las páginas de arriba): cada <img> con alt (vacío solo
// si es decorativa) y con width y height (sin saltos de diseño), y cada <video> con controls.
const htmlFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? htmlFiles(join(dir, e.name)) : e.name.endsWith('.html') ? [join(dir, e.name)] : []));
const rootDir = fileURLToPath(new URL(`../${root}/`, import.meta.url));
for (const path of existsSync(rootDir) ? htmlFiles(rootDir) : []) {
  const file = path.slice(rootDir.length);
  const html = readFileSync(path, 'utf8');
  for (const m of html.matchAll(/<img\b[^>]*>/g)) {
    check(/\salt=/.test(m[0]), `${file}: <img> sin alt: ${m[0].slice(0, 80)}`);
    check(/\swidth="\d+"/.test(m[0]) && /\sheight="\d+"/.test(m[0]), `${file}: <img> sin width o height: ${m[0].slice(0, 80)}`);
  }
  for (const m of html.matchAll(/<video\b[^>]*>/g)) check(/\scontrols[\s>=]/.test(m[0]), `${file}: <video> sin controls: ${m[0].slice(0, 80)}`);
}

for (const f of ['404.html', 'index.html', 'robots.txt', 'sitemap-index.xml', 'og.png', 'favicon.svg', 'favicon.ico', 'logo.webp']) {
  check(has(f), `falta ${root}/${f}`);
}
// Solo español: no debe existir ninguna ruta en inglés
check(!has('en/index.html') && !has('en'), 'dist/en no debería existir (sitio solo en español)');
check(read('index.html').includes('/es/'), 'index.html debe redirigir a /es/');

for (const file of pages) {
  if (!has(file)) { errors.push(`falta dist/${file}`); continue; }
  const html = read(file);
  check(html.includes('<html lang="es"'), `${file}: lang distinto de es`);
  check((html.match(/<h1[\s>]/g) ?? []).length === 1, `${file}: debe tener exactamente un h1`);
  check(/<title>[^<]+<\/title>/.test(html), `${file}: sin title`);
  check(/<meta name="description" content="[^"]+"/.test(html), `${file}: sin meta description`);
  check(/<link rel="canonical" href="https?:\/\//.test(html), `${file}: sin canonical absoluto`);
  check(!/hreflang=/.test(html), `${file}: no debe tener hreflang`);
  check(/<main[\s>]/.test(html), `${file}: sin landmark main`);
  check(html.includes('class="skip-link"'), `${file}: sin skip link`);
  check(!/\{\{|undefined|\[object Object\]/.test(html), `${file}: texto roto o placeholder`);
  check(!/Tu Marca|consultor[ií]a|mailto:|linkedin/i.test(html), `${file}: rastro de la plantilla, email o LinkedIn`);
  if (strict) check(!html.includes('example.com'), `${file}: contiene example.com`);
}

const home = read('es/index.html');
// Clientes y preguntas se ocultan (con su enlace del menú) cuando no queda contenido real
const sections = { hacemos: true, talleres: true, galeria: true, clientes: testimonials.length > 0, encargar: true, faq: faq.length > 0, contacto: true };
for (const [id, shown] of Object.entries(sections)) {
  check(home.includes(`id="${id}"`) === shown, `es/index.html: la sección #${id} ${shown ? 'debería estar' : 'no debería estar'}`);
  check(shown || !home.includes(`href="#${id}"`), `es/index.html: queda un enlace a la sección #${id}, que está oculta`);
}

// WhatsApp: cada ubicación lleva su propio texto de arranque (docs/medicion.md)
const msgs = site.whatsapp.messages;
for (const key of ['header', 'hero', 'macetas', 'kokedamas', 'arreglos', 'souvenirs', 'order', 'contact', 'waitlistHero', 'waitlistEvents']) {
  check(home.includes(encodeURIComponent(msgs[key])), `es/index.html: falta el link de WhatsApp con el texto "${key}"`);
}
// WhatsApp: los dos números y el mensaje precargado del taller
for (const w of site.contact.whatsapp) check(home.includes(`https://wa.me/${w.phone}`), `es/index.html: falta el link de WhatsApp ${w.phone}`);
check(home.includes(site.contact.instagram.url), 'es/index.html: falta el link de Instagram');

// Eventos: solo los vigentes (fecha >= hoy en Argentina) y cada uno con su botón de reserva
const upcoming = events.filter((e) => e.date >= today);
for (const e of events) {
  const shown = home.includes(`data-event="${e.id}"`);
  check(shown === e.date >= today, `es/index.html: el evento ${e.id} (${e.date}) ${shown ? 'no debería mostrarse' : 'debería mostrarse'}`);
}
if (upcoming.length) {
  // El mensaje precargado sale de la plantilla del JSON (hasta el título del taller)
  const first = [...upcoming].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
  const start = msgs.event.split('{title}')[0] + first.title;
  const href = `wa.me/${site.contact.whatsapp[0].phone}?text=${encodeURIComponent(start)}`;
  check(home.includes(href), 'es/index.html: el botón de reserva no tiene el mensaje precargado');
} else {
  check(home.includes(site.events.empty), 'es/index.html: sin eventos vigentes debe mostrar el mensaje vacío');
  check(home.includes('data-hero-waitlist'), 'es/index.html: sin evento destacado el hero debe mostrar el aviso');
}

// ids únicos (el loader de Astro pisaría los repetidos sin avisar)
for (const [name, list] of [['events.json', events], ['gallery.json', gallery]]) {
  check(new Set(list.map((i) => i.id)).size === list.length, `${name}: hay ids repetidos`);
}

// Galería: un botón por ítem, con alt reales, y el lightbox accesible
check((home.match(/<button[^>]*\sdata-tile[\s>]/g) ?? []).length === gallery.length, 'es/index.html: la galería debe tener un tile por ítem');
if (gallery.length) check(home.includes('<dialog'), 'es/index.html: falta el <dialog> del lightbox');
else {
  // Sin fotos reales: estado vacío amable con enlace a Instagram, sin grilla, filtros ni lightbox
  check(home.includes(site.gallery.empty), 'es/index.html: galería vacía debe mostrar el mensaje amable');
  check(!home.includes('<dialog') && !home.includes('data-filter'), 'es/index.html: galería vacía no debe tener lightbox ni filtros');
}
for (const g of gallery) {
  check(home.includes(`data-src="${g.src}"`), `es/index.html: falta ${g.src} en la galería`);
  check(has((g.type === 'video' ? g.poster : g.src).slice(1)), `falta dist${g.type === 'video' ? g.poster : g.src}`);
}

// JSON-LD: teléfono e Instagram, sin email
const ld = JSON.parse(home.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)?.[1] ?? '{}');
check(ld.telephone === `+${site.contact.whatsapp[0].phone}`, 'JSON-LD: telephone incorrecto');
check(Array.isArray(ld.sameAs) && ld.sameAs.includes(site.contact.instagram.url), 'JSON-LD: sameAs debe incluir Instagram');
check(!('email' in ld), 'JSON-LD: no debe tener email');
check(ld.name === site.brand.name, 'JSON-LD: name debe ser brand.name');
check(!/application\/ld\+json/.test(read('es/privacidad/index.html')), 'privacidad: no debe tener JSON-LD');
check(home.includes(`<meta name="theme-color" content="${site.brand.themeColor}"`), 'es/index.html: theme-color debe ser brand.themeColor');
check(home.includes(site.brand.copyrightHolder), 'es/index.html: falta el titular del copyright');

// 404: sin canonical ni JSON-LD, y con noindex
const nf = read('404.html');
check(!/rel="canonical"/.test(nf), '404.html: no debe tener canonical');
check(!/application\/ld\+json/.test(nf), '404.html: no debe tener JSON-LD');
check(/<meta name="robots" content="noindex"/.test(nf), '404.html: falta noindex');

// Build de producción (SITE_STRICT=1): no puede salir con ejemplos ni textos pendientes
if (strict) {
  for (const file of pages) {
    check(!read(file).includes('[Editar]'), `${file}: contiene "[Editar]" (completar o borrar los textos pendientes)`);
  }
  check(!/data-mock="true"/.test(home), 'es/index.html: la galería tiene ítems de ejemplo (mock)');
  check(!/class="[^"]*chip-mock/.test(home), 'es/index.html: hay eventos, testimonios o ítems marcados como ejemplo (mock)');
  // Con HIDE_MOCKS los fixtures siguen en el repo pero no salen en el HTML: lo que importa es el dist
  if (!hide) {
    const mocks = [...events.filter((e) => e.mock && e.date >= today), ...gallery.filter((g) => g.mock), ...site.clients.items.filter((t) => t.mock)];
    check(mocks.length === 0, `hay ${mocks.length} elementos mock vigentes en los datos`);
  }
}
if (hide) {
  const badges = [site.events.mockBadge, site.gallery.mockBadge, site.clients.mockBadge];
  for (const b of new Set(badges)) check(!home.includes(`>${b}<`), `es/index.html: con ejemplos ocultos no puede aparecer "${b}"`);
  check(!home.includes('[Editar]'), 'es/index.html: con ejemplos ocultos no puede aparecer "[Editar]"');
}

// robots y sitemap
check(read('robots.txt').includes('Sitemap:'), 'robots.txt sin Sitemap');
check(/^Disallow: \/admin$/m.test(read('robots.txt')) && /^Disallow: \/api$/m.test(read('robots.txt')), 'robots.txt: faltan Disallow de /admin y /api');
// El panel no es estático: no debe haber HTML de /admin ni de /api en la salida pública
check(!has('admin') && !has('api'), 'el build estático no debe contener /admin ni /api');
const sm = has('sitemap-0.xml') ? read('sitemap-0.xml') : '';
check(sm.includes('/es/') && !sm.includes('/en/'), 'sitemap-0.xml: debe listar /es/ y ninguna ruta /en/');
check(!/\/(admin|api)(\/|<)/.test(sm), 'sitemap-0.xml: no debe listar /admin ni /api');
check(!/hreflang|xhtml:link/.test(sm), 'sitemap-0.xml: no debe tener alternos de idioma');

// La CSP del panel (script-src 'self', sin estilos inline) exige que las rutas /admin y /api no produzcan nada inline.
// Solo se puede revisar si el build dejó la salida del servidor (.vercel/output).
const panel = loadPanelBuild(fileURLToPath(new URL('../', import.meta.url)));
if (panel) errors.push(...checkPanelBuild(panel).map((e) => `panel/CSP: ${e}`));
else console.warn('smoke: no hay .vercel/output; se omite el chequeo de la CSP del panel');

if (errors.length) {
  console.error('Smoke test FALLÓ:\n- ' + errors.join('\n- '));
  process.exit(1);
}
console.log(`Smoke test OK (${pages.length} páginas revisadas)`);
