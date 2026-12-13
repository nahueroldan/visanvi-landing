import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkPanelBuild, loadPanelBuild, type PanelBuild } from '../scripts/panel-csp-check.mjs';

const ok = (): PanelBuild => ({
  manifest: {
    routes: [{ routeData: { route: '/admin' }, scripts: [], styles: [{ type: 'external', src: '_astro/A.css' }] }, { routeData: { route: '/es' }, scripts: [], styles: [] }],
    inlinedScripts: [['/x/src/components/Gallery.astro?astro&type=script&index=0&lang.ts', 'a'], ['/x/src/components/PublicScripts.astro?astro&type=script', 'b'], ['/x/src/pages/es/index.astro?astro', 'c']],
  },
  chunks: { 'chunks/AdminLayout.mjs': '<div class="adm-bar"></div><script src="/admin.js" defer></script>', 'chunks/Gallery.mjs': '<p style="x">sin clases del panel</p>' },
  sources: { 'src/layouts/AdminLayout.astro': '<script slot="scripts" is:inline src="/admin.js" defer></script>\n<style is:global>.adm-bar{}</style>' },
});

describe('chequeo de la CSP sobre el build del panel (la lógica, con entradas sintéticas)', () => {
  it('una salida correcta no da errores (el style= del sitio público no cuenta)', () => {
    expect(checkPanelBuild(ok())).toEqual([]);
  });

  it('falla si una ruta del panel tiene un script o estilo inline en el manifest', () => {
    const b = ok();
    b.manifest.routes[0].scripts = [{ type: 'inline', children: 'alert(1)' }];
    expect(checkPanelBuild(b)).toEqual([expect.stringContaining('/admin')]);
  });

  it('falla si un script inline pertenece al panel y no al sitio público', () => {
    const b = ok();
    b.manifest.inlinedScripts.push(['/x/src/layouts/AdminLayout.astro?astro&type=script&index=0&lang.ts', 'x']);
    expect(checkPanelBuild(b)).toEqual([expect.stringContaining('AdminLayout.astro')]);
  });

  it('falla con style= o <style> en una plantilla compilada del panel', () => {
    const b = ok();
    b.chunks['chunks/Form.mjs'] = '<div class="adm-field" style="width:1px"></div><style>x{}</style>';
    expect(checkPanelBuild(b)).toHaveLength(2);
  });

  it('falla en la fuente con <script is:inline> sin src, style= o <style> no global', () => {
    const b = ok();
    b.sources['src/pages/admin/x.astro'] = '<script is:inline>alert(1)</script><p style="a:b"></p><style>p{}</style>';
    expect(checkPanelBuild(b)).toHaveLength(3);
  });
});

describe('chequeo de la CSP sobre el build real (corre solo si existe .vercel/output)', () => {
  const build = loadPanelBuild(fileURLToPath(new URL('../', import.meta.url)));
  it.skipIf(!build)('las rutas /admin y /api no producen scripts ni estilos inline', () => {
    expect(checkPanelBuild(build!)).toEqual([]);
  });
});
