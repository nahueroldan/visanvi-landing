// Chequeo del build del panel contra la CSP (script-src 'self', sin estilos inline): corre en `npm run smoke` si existe
// .vercel/output y lo prueba tests/panel-csp-check.test.ts. El HTML del panel se genera en cada pedido, así que se
// revisa lo que lo produce: el manifest de rutas de Astro, los chunks compilados de las plantillas del panel y su fuente.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const SERVER_DIR = '.vercel/output/functions/_render.func/.vercel/output/server';

/** Los únicos scripts que Astro puede dejar inline son los del sitio público. */
const PUBLIC_INLINE_SCRIPT = /(^|[\\/])src[\\/](components[\\/](Gallery|PublicScripts)\.astro|pages[\\/]es[\\/])/;
/** Plantillas de la home que también usa la vista previa del panel: sus `style=` solo pueden existir apagados en modo preview. */
const PREVIEW_SHARED = ['HomePage', 'HomeSections', 'LiveText', 'EventCard', 'GalleryGrid', 'Leaf', 'ExtLink'];
const GUARDED_STYLE = /^style=\{(preview \? undefined|sty\()/;
const isPanelRoute = (route) => /^\/(admin|api)(\/|$)/.test(route);

export function parseManifest(entrySource) {
  const m = entrySource.match(/deserializeManifest\((\{.*\})\);\n/);
  if (!m) throw new Error('no se encontró el manifest en entry.mjs');
  return JSON.parse(m[1]);
}

/**
 * @param {{ manifest: any, chunks: Record<string, string>, sources: Record<string, string>, previewSources?: Record<string, string> }} input
 * @returns {string[]} errores
 */
export function checkPanelBuild({ manifest, chunks, sources, previewSources = {} }) {
  const errors = [];
  for (const r of manifest.routes ?? []) {
    const route = r.routeData?.route ?? '';
    if (!isPanelRoute(route)) continue;
    for (const s of [...(r.scripts ?? []), ...(r.styles ?? [])]) if (s.type === 'inline') errors.push(`${route}: la ruta del panel tiene un ${s.children !== undefined && s.src === undefined ? 'script o estilo' : 'recurso'} inline en el manifest`);
  }
  for (const [key] of manifest.inlinedScripts ?? []) {
    if (!PUBLIC_INLINE_SCRIPT.test(key)) errors.push(`script inline fuera del sitio público: ${String(key).replace(/^.*src[\\/]/, 'src/')}`);
  }
  // Plantillas compiladas del panel (las que usan clases adm-*): ni `style=` ni <style>.
  for (const [file, code] of Object.entries(chunks)) {
    if (!code.includes('adm-')) continue;
    if (/\sstyle=/.test(code)) errors.push(`${file}: atributo style= en una plantilla del panel`);
    if (/<style[\s>]/.test(code)) errors.push(`${file}: <style> inline en una plantilla del panel`);
  }
  // Fuente del panel: sin <script is:inline> sin src, sin style= y sin <style> que no sea is:global (esos Astro los extrae a un .css).
  for (const [file, src] of Object.entries(sources)) {
    for (const m of src.matchAll(/<script\b[^>]*>/g)) if (/\bis:inline\b/.test(m[0]) && !/\ssrc=/.test(m[0])) errors.push(`${file}: <script is:inline> sin src`);
    if (/\sstyle=/.test(src)) errors.push(`${file}: atributo style=`);
    for (const m of src.matchAll(/<style\b[^>]*>/g)) if (!/\bis:global\b/.test(m[0]) || /\bis:inline\b/.test(m[0])) errors.push(`${file}: <style> que no es is:global`);
  }
  // Plantillas compartidas con la home pública: todo `style=` tiene que ir apagado en la vista previa; sin <style> ni scripts inline propios.
  for (const [file, src] of Object.entries(previewSources)) {
    for (const m of src.matchAll(/\sstyle=(?:\{[^}]*\}|"[^"]*"|'[^']*')/g)) if (!GUARDED_STYLE.test(m[0].trim())) errors.push(`${file}: style= que la vista previa no apaga (${m[0].trim().slice(0, 40)})`);
    if (/<style[\s>]/.test(src)) errors.push(`${file}: <style> en una plantilla compartida con la vista previa`);
  }
  return errors;
}

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []);

/** Fuentes del panel que se revisan: todas las pantallas de src/pages/admin, el layout y los componentes del panel. */
export const PANEL_COMPONENTS = ['EventForm', 'MediaForm', 'PublishBanner', 'CronSummary', 'PreviewBar', 'TextFieldCard', 'LivePreviewCard', 'AdminNote', 'SectionEditor', 'PublishModal', 'PendingList'];
export function panelSourceFiles(rootDir) {
  return [
    ...walk(join(rootDir, 'src/pages/admin')),
    join(rootDir, 'src/layouts/AdminLayout.astro'),
    ...PANEL_COMPONENTS.map((n) => join(rootDir, `src/components/${n}.astro`)),
  ].filter((f) => f.endsWith('.astro') && existsSync(f));
}

/** Lee el build real y las fuentes del panel. Devuelve null si no hay build del servidor. */
export function loadPanelBuild(rootDir) {
  const server = join(rootDir, SERVER_DIR);
  if (!existsSync(join(server, 'entry.mjs'))) return null;
  const manifest = parseManifest(readFileSync(join(server, 'entry.mjs'), 'utf8'));
  const chunks = Object.fromEntries(walk(join(server, 'chunks')).filter((f) => f.endsWith('.mjs')).map((f) => [f.slice(server.length + 1), readFileSync(f, 'utf8')]));
  const panelSources = panelSourceFiles(rootDir);
  const sources = Object.fromEntries(panelSources.map((f) => [f.slice(rootDir.length + 1), readFileSync(f, 'utf8')]));
  const previewSources = Object.fromEntries(
    [...PREVIEW_SHARED.map((n) => join(rootDir, `src/components/${n}.astro`)), join(rootDir, 'src/layouts/Layout.astro')].filter((f) => existsSync(f)).map((f) => [f.slice(rootDir.length + 1), readFileSync(f, 'utf8')]),
  );
  return { manifest, chunks, sources, previewSources };
}
