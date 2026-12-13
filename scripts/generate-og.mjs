// Genera public/og.png (1200x630) renderizando HTML con Chromium y las fuentes del sitio.
// Uso: npm run og
// Requiere Chromium: `npx playwright install chromium`, o CHROMIUM_PATH con la ruta a un ejecutable.
import { chromium } from 'playwright-core';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const fontUrl = (pkg, file) =>
  pathToFileURL(fileURLToPath(new URL(`node_modules/@fontsource-variable/${pkg}/files/${file}`, root))).href;

// Nombre, título y líneas de la terminal salen de src/content/site/es.json (fuente única)
const site = JSON.parse(readFileSync(new URL('src/content/site/es.json', root), 'utf8'));
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const termOut = (cmd) => site.terminal.lines.find((l) => l.cmd === cmd)?.out ?? '';
const role = site.brand.jobTitle.charAt(0) + site.brand.jobTitle.slice(1).toLowerCase();

function resolveChromium() {
  const candidates = [];
  try {
    candidates.push(chromium.executablePath());
  } catch {}
  if (process.env.CHROMIUM_PATH) candidates.unshift(process.env.CHROMIUM_PATH);
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) {
    console.error(
      'No se encontró Chromium. Instalalo con `npx playwright install chromium` ' +
        'o definí CHROMIUM_PATH con la ruta al ejecutable.',
    );
    process.exit(1);
  }
  return found;
}

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Montserrat;font-weight:100 900;src:url("${fontUrl('montserrat', 'montserrat-latin-wght-normal.woff2')}") format("woff2")}
@font-face{font-family:"Geist Mono";font-weight:100 900;src:url("${fontUrl('geist-mono', 'geist-mono-latin-wght-normal.woff2')}") format("woff2")}
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;background:#000;font-family:Montserrat,sans-serif;color:#fff;position:relative;overflow:hidden}
.card{position:absolute;inset:40px;background:#181818;border:2px solid #313131;border-radius:24px;padding:96px 64px 56px}
h1{margin-top:0;font-size:84px;line-height:1;font-weight:600;letter-spacing:-0.02em}
.sub{margin-top:20px;font-size:36px;font-weight:500;color:#fff}
.stack{margin-top:18px;font-size:26px;font-weight:400;color:#9b9b9b}
.term{position:absolute;right:56px;bottom:40px;width:390px;background:#000;border:2px solid #313131;border-radius:16px;overflow:hidden}
.bar{display:flex;gap:8px;padding:11px 16px;border-bottom:2px solid #313131}
.bar i{width:12px;height:12px;border-radius:50%;background:#313131}
.body{padding:12px 18px 14px;font-family:"Geist Mono",monospace;font-size:15px;line-height:1.3}
.cmd{color:#fff;margin-top:8px}.cmd:first-child{margin-top:0}
.cmd b{color:#7cffb2;font-weight:500}
.out{color:#9b9b9b;white-space:nowrap}
</style></head><body><div class="card">
<h1>${esc(site.brand.name)}</h1>
<div class="sub">${esc(site.hero.eyebrow)}</div>
<div class="stack">${esc(site.brand.knowsAbout.slice(0, 4).join(' · '))}</div>
<div class="term"><div class="bar"><i></i><i></i><i></i></div><div class="body">
<div class="cmd"><b>$</b> whoami</div><div class="out">${esc(role)}</div>
<div class="cmd"><b>$</b> ai</div><div class="out">${esc(termOut('ai'))}</div>
<div class="cmd"><b>$</b> status</div><div class="out">${esc(termOut('status'))}</div>
</div></div></div></body></html>`;

const browser = await chromium.launch({ executablePath: resolveChromium() });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  // Se carga desde un archivo local: about:blank no puede leer fuentes file://
  const tmp = mkdtempSync(join(tmpdir(), 'og-'));
  const htmlPath = join(tmp, 'og.html');
  writeFileSync(htmlPath, html);
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
  rmSync(tmp, { recursive: true, force: true });
  await page.evaluate(() => document.fonts.ready);
  const fonts = await page.evaluate(() => [document.fonts.check('600 20px Montserrat'), document.fonts.check('400 20px "Geist Mono"')]);
  if (!fonts.every(Boolean)) throw new Error('No se cargaron las fuentes Montserrat / Geist Mono');
  await page.screenshot({ path: fileURLToPath(new URL('public/og.png', root)), type: 'png' });
} finally {
  await browser.close();
}
console.log('public/og.png generado');
