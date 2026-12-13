// Genera public/og.png (1200x630) renderizando HTML con Chromium, las fuentes del sitio y el logo.
// Uso: npm run og
// Requiere Chromium: `npx playwright install chromium`, o CHROMIUM_PATH con la ruta a un ejecutable.
import { chromium } from 'playwright-core';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const nm = (pkg, file) => pathToFileURL(fileURLToPath(new URL(`node_modules/${pkg}/files/${file}`, root))).href;
const logo = pathToFileURL(fileURLToPath(new URL('public/logo.webp', root))).href;

// Nombre, lema y líneas salen de src/content/site/es.json (fuente única)
const site = JSON.parse(readFileSync(new URL('src/content/site/es.json', root), 'utf8'));
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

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
@font-face{font-family:"Kaushan Script";src:url("${nm('@fontsource/kaushan-script', 'kaushan-script-latin-400-normal.woff2')}") format("woff2")}
@font-face{font-family:Nunito;font-weight:200 1000;src:url("${nm('@fontsource-variable/nunito', 'nunito-latin-wght-normal.woff2')}") format("woff2")}
@font-face{font-family:Caveat;font-weight:400 700;src:url("${nm('@fontsource-variable/caveat', 'caveat-latin-wght-normal.woff2')}") format("woff2")}
@font-face{font-family:"Cormorant Garamond";font-weight:300 700;src:url("${nm('@fontsource-variable/cormorant-garamond', 'cormorant-garamond-latin-wght-normal.woff2')}") format("woff2")}
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;background:#F6F0DC;font-family:Nunito,sans-serif;color:#33402B;position:relative;overflow:hidden}
.card{position:absolute;inset:36px;background:#FFFBEF;border:3px solid #3E8A3C;border-radius:48px;padding:0 64px;display:flex;align-items:center;gap:56px}
.logo{flex:none;width:384px;height:384px;border-radius:50%;box-shadow:0 18px 40px -22px rgba(47,74,34,.6)}
.eyebrow{font-family:"Cormorant Garamond",serif;font-weight:700;font-size:28px;letter-spacing:.32em;text-transform:uppercase;color:#2F7A2D}
h1{margin-top:14px;font-family:"Kaushan Script",cursive;font-weight:400;font-size:92px;line-height:1.05;color:#2F4A22}
.brush{display:inline-block;margin-top:6px;padding:0 10px 0 4px;background:linear-gradient(transparent 62%,rgba(156,176,143,.7) 62%,rgba(156,176,143,.7) 92%,transparent 92%)}
.sub{margin-top:26px;font-size:34px;font-weight:700;color:#33402B;line-height:1.25}
.hand{margin-top:20px;font-family:Caveat,cursive;font-weight:600;font-size:46px;color:#B93C52}
</style></head><body><div class="card">
<img class="logo" src="${logo}" alt="">
<div>
<div class="eyebrow">${esc(site.brand.tagline)}</div>
<h1>${esc(site.brand.name)}</h1>
<div class="sub">${esc(site.hero.title)}</div>
<div class="hand">${esc(site.brand.location)} ♡</div>
</div></div></body></html>`;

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
  const fonts = await page.evaluate(() => ['400 20px "Kaushan Script"', '700 20px Nunito', '600 20px Caveat', '700 20px "Cormorant Garamond"'].map((f) => document.fonts.check(f)));
  if (!fonts.every(Boolean)) throw new Error('No se cargaron las fuentes Kaushan Script / Nunito / Caveat / Cormorant Garamond');
  await page.screenshot({ path: fileURLToPath(new URL('public/og.png', root)), type: 'png' });
} finally {
  await browser.close();
}
console.log('public/og.png generado');
