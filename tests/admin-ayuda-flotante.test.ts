// Botón flotante "Ayuda" y cartel de ayuda (un <dialog> nativo en todas las pantallas del panel), primera vez con el cartel abierto,
// Inicio limpio con una sola línea de estado y la barra de arriba. Las pantallas se renderizan con datos reales (PGlite).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkPanelBuild, panelSourceFiles } from '../scripts/panel-csp-check.mjs';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import Ayuda from '../src/pages/admin/ayuda.astro';
import Ajustes from '../src/pages/admin/ajustes.astro';
import NewEvent from '../src/pages/admin/eventos/nuevo.astro';
import EventsIndex from '../src/pages/admin/eventos/index.astro';
import NewMedia from '../src/pages/admin/galeria/nueva.astro';
import MediaIndex from '../src/pages/admin/galeria/index.astro';
import Home from '../src/pages/admin/index.astro';
import Publish from '../src/pages/admin/publicar/index.astro';
import Done from '../src/pages/admin/publicar/listo.astro';
import CloseAll from '../src/pages/admin/sesiones/cerrar-todas.astro';
import TextsIndex from '../src/pages/admin/textos/index.astro';
import Preview from '../src/pages/admin/vista-previa.astro';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE site_texts, events, media, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false, last_publish_at = NULL, last_change_at = NULL`);
  vi.unstubAllEnvs();
});

const ORIGIN = 'https://visanvi.example';
const user = { email: 'ana@example.com', tokenHash: 'h' };
const PHONE = '5491100001234';
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

const render = async (page: unknown, path: string, o: { cookie?: string; locals?: object } = {}) => {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const headers: Record<string, string> = o.cookie ? { cookie: o.cookie } : {};
  const res = await c.renderToResponse(page as never, { request: new Request(`http://localhost:4321${path}`, { headers }), locals: o.locals ?? { user } } as never);
  return res.text();
};
const dialogOf = (html: string) => /<dialog class="hd-dialog"[\s\S]*?<\/dialog>/.exec(html)![0];
const FAB = '<a href="/admin/ayuda" class="adm-fab" data-help-open>Ayuda</a>';

const SCREENS: [string, unknown, string][] = [
  ['inicio', Home, '/admin'], ['textos', TextsIndex, '/admin/textos'], ['eventos', EventsIndex, '/admin/eventos'], ['eventos/nuevo', NewEvent, '/admin/eventos/nuevo'],
  ['galeria', MediaIndex, '/admin/galeria'], ['galeria/nueva', NewMedia, '/admin/galeria/nueva'], ['publicar', Publish, '/admin/publicar'],
  ['publicar/listo', Done, '/admin/publicar/listo?r=ok'], ['ajustes', Ajustes, '/admin/ajustes'], ['cerrar-todas', CloseAll, '/admin/sesiones/cerrar-todas'],
];

describe('botón flotante "Ayuda"', () => {
  it('está en todas las pantallas del panel, con la palabra "Ayuda", y es un enlace a /admin/ayuda (sin JavaScript sirve igual)', async () => {
    await t.pg.exec(`UPDATE site_state SET dirty = true`);
    for (const [name, page, path] of SCREENS) {
      const html = await render(page, path);
      expect(html.split(FAB).length - 1, name).toBe(1);
      expect(html, name).not.toContain('Ayuda: guías paso a paso');
    }
  });

  it('en Ayuda no se ofrece a sí mismo ni trae el cartel; en la vista previa no hay botón flotante ni cartel', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', PHONE);
    const help = await render(Ayuda, '/admin/ayuda');
    expect(help).not.toContain('adm-fab');
    expect(help).not.toContain('data-help-dialog');
    expect(help).not.toContain('admin-help.js');
    expect(help).toContain(`href="https://wa.me/${PHONE}?text=`); // la pantalla de ayuda mantiene su botón de WhatsApp
    const preview = await render(Preview, '/admin/vista-previa');
    expect(preview).not.toContain('adm-fab');
    expect(preview).not.toContain('data-help-dialog');
  });

  it('la hoja lo dibuja arriba de todo a la derecha, respeta el área segura, mide 64 px y 20 px, y se esconde con un campo de texto enfocado', () => {
    const css = read('src/components/HelpDialog.astro');
    const fab = /\.adm-fab \{([^}]*)\}/.exec(css)![1]!;
    expect(fab).toContain('position: fixed');
    expect(fab).toMatch(/right: max\(1rem, env\(safe-area-inset-right\)\)/);
    expect(fab).toMatch(/bottom: max\(1rem, env\(safe-area-inset-bottom\)\)/);
    expect(fab).toContain('min-height: 64px');
    expect(fab).toContain('font-size: 1.25rem');
    expect(css).toContain('html:has(textarea:focus, input:focus:not(');
    expect(css).toContain(') .adm-fab { display: none; }');
    // el final de cada pantalla deja lugar libre para que el botón no tape el último botón
    expect(read('src/layouts/AdminLayout.astro')).toMatch(/\.adm-main \{[^}]*padding: 1\.5rem 1rem 7rem/);
  });

  it('contraste de la letra sobre el fondo del botón: 7 a 1 o más', () => {
    const lum = (short: string) => {
      const hex = short.length === 4 ? `#${[...short.slice(1)].map((d) => d + d).join('')}` : short;
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    };
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const css = read('src/components/HelpDialog.astro');
    const bg = /\.adm-fab \{[^}]*background: (#[0-9a-f]{3,6})/.exec(css)![1]!;
    const fg = /\.adm-fab \{[^}]*[^-]color: (#[0-9a-f]{3,6})/.exec(css)![1]!;
    expect(ratio(bg, fg)).toBeGreaterThanOrEqual(7);
  });
});

describe('cartel de ayuda', () => {
  it('es un <dialog> con título "Ayuda", los 3 mensajes y los enlaces, sin estilos ni scripts inline', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', PHONE);
    const html = await render(NewEvent, '/admin/eventos/nuevo');
    const d = dialogOf(html);
    expect(d).toMatch(/^<dialog class="hd-dialog" data-help-dialog aria-labelledby="hd-title">/); // cerrado: solo se abre al tocar
    expect(d).toContain('<h2 id="hd-title" class="hd-title">Ayuda</h2>');
    for (const m of ['Esto es tu panel', 'Así cambiás algo', 'Así lo publicás']) expect(d).toContain(`>${m}</h3>`);
    expect(d).toContain('Desde acá cambiás los textos, las fotos y los talleres de tu página.');
    expect(d).toContain('Tocá el texto, escribilo y tocá Listo. Se guarda solo.');
    expect(d).toContain('Tocá Publicar, arriba. Tus clientas lo ven en unos minutos.');
    expect(d).toContain('<a href="/admin/ayuda" class="hd-link">Guías paso a paso</a>');
    expect(d).toContain('<a href="/admin/ayuda#pantalla-de-inicio" class="hd-link">Agregar a la pantalla de inicio</a>');
    expect(d).toContain(`href="https://wa.me/${PHONE}?text=`);
    expect(d).toContain('>Escribinos por WhatsApp</a>');
    expect(d).toContain('<button type="button" class="btn btn-primary hd-ok" data-help-close>Entendido</button>');
    expect(d).toMatch(/<button type="button" class="btn btn-ghost hd-close" data-help-close hidden>Cerrar<\/button>/); // sin JS no hay nada que cerrar
    expect(d).not.toMatch(/\sstyle=|<style|<script|onclick/);
    expect(html).toContain('<script src="/admin-help.js" defer>');
    // el ancla existe en la pantalla de Ayuda
    expect(await render(Ayuda, '/admin/ayuda')).toContain('<h2 id="pantalla-de-inicio">');
  });

  it('sin la variable de WhatsApp: el texto "avisale a quien te armó la página" y ningún enlace a wa.me', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', '');
    const d = dialogOf(await render(Home, '/admin'));
    expect(d).toContain('Si necesitás ayuda, avisale a quien te armó la página.');
    expect(d).not.toContain('wa.me');
    expect(d).not.toContain('Escribinos por WhatsApp');
  });

  it('la ayuda ya no está repetida: ni tarea en el Inicio, ni pie en cada pantalla', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', PHONE);
    for (const [name, page, path] of SCREENS) {
      const html = await render(page, path);
      expect(html, name).not.toContain('<aside class="adm-help"');
      expect(html, name).not.toContain('adm-help-btn');
      expect(html, name).not.toContain('Guías paso a paso</span>');
      expect(html.match(/Escribinos por WhatsApp<\/a>/g), name).toHaveLength(1);
    }
  });

  it('public/admin-help.js: foco en "Cerrar", Escape/fondo/botones cierran y devuelven el foco; sin showModal no toca nada', () => {
    const run = (o: { hasModal: boolean; opened?: boolean; welcome?: boolean }) => {
      const calls: string[] = [];
      const on = (reg: Record<string, ((e: any) => void)[]>) => (type: string, fn: (e: any) => void) => { (reg[type] ??= []).push(fn); };
      const closeL: Record<string, ((e: any) => void)[]> = {};
      const closeBtn: any = { hidden: true, addEventListener: on(closeL), focus: () => calls.push('focus-cerrar') };
      const okL: Record<string, ((e: any) => void)[]> = {};
      const okBtn: any = { hidden: false, addEventListener: on(okL) };
      const dl: Record<string, ((e: any) => void)[]> = {};
      const attrs = new Set<string>(o.opened ? ['open'] : []);
      const formL: Record<string, ((e: any) => void)[]> = {};
      const form: any = { action: '/api/admin/bienvenida', addEventListener: on(formL), submit: () => calls.push('form-submit') };
      const dialog: any = {
        open: !!o.opened, addEventListener: on(dl),
        hasAttribute: (n: string) => attrs.has(n), removeAttribute: (n: string) => { attrs.delete(n); dialog.open = false; calls.push('remove-open'); },
        querySelectorAll: () => [closeBtn, okBtn],
        querySelector: (s: string) => (s === '.hd-close' ? closeBtn : s.includes('data-help-welcome') ? (o.welcome ? form : null) : null),
        close() { if (!this.open) return; this.open = false; calls.push('close'); dl.close?.forEach((f) => f({})); },
      };
      if (o.hasModal) dialog.showModal = () => { dialog.open = true; calls.push('showModal'); };
      const ol: Record<string, ((e: any) => void)[]> = {};
      const opener: any = { addEventListener: on(ol), focus: () => calls.push('focus-opener') };
      const doc: any = { querySelector: (s: string) => (s.includes('data-help-dialog') ? dialog : s === '[data-help-open]' ? opener : null), querySelectorAll: () => [opener], contains: () => true };
      const fetchCalls: unknown[][] = [];
      const FormData = class { constructor(public f: unknown) {} *[Symbol.iterator]() { yield ['accion', 'ocultar']; } };
      const ctx = vm.createContext({ document: doc, fetch: (...a: unknown[]) => { fetchCalls.push(a); return Promise.resolve({}); }, FormData, URLSearchParams });
      vm.runInContext(read('public/admin-help.js'), ctx);
      return { calls, closeBtn, closeL, okL, dl, ol, opener, dialog, formL, fetchCalls, click: () => ol.click!.forEach((f) => f({ preventDefault: () => calls.push('prevent'), currentTarget: opener })) };
    };
    const a = run({ hasModal: true });
    expect(a.closeBtn.hidden).toBe(false); // con JS aparece "Cerrar"
    a.click();
    expect(a.calls).toEqual(['prevent', 'showModal', 'focus-cerrar']);
    a.dl.click!.forEach((f) => f({ target: a.dialog })); // toque en el fondo
    expect(a.calls.slice(-2)).toEqual(['close', 'focus-opener']);
    a.click(); a.okL.click!.forEach((f) => f({})); // "Entendido" (sin primera vez) solo cierra
    expect(a.calls.slice(-2)).toEqual(['close', 'focus-opener']);
    a.click(); a.dl.click!.forEach((f) => f({ target: {} })); // un toque dentro del cartel no cierra
    expect(a.dialog.open).toBe(true);
    // sin showModal el botón sigue siendo un enlace común
    expect(Object.keys(run({ hasModal: false }).ol)).toEqual([]);
    // primera vez: el cartel viene abierto del servidor y el script lo abre como cartel; "Entendido" manda el formulario sin salir
    const f = run({ hasModal: true, opened: true, welcome: true });
    expect(f.calls).toEqual(['remove-open', 'showModal', 'focus-cerrar']);
    const submit = { preventDefault: () => f.calls.push('prevent-submit') };
    f.formL.submit!.forEach((fn) => fn(submit));
    expect(f.fetchCalls).toHaveLength(1);
    expect(f.fetchCalls[0]![0]).toBe('/api/admin/bienvenida');
    expect(f.fetchCalls[0]![1]).toMatchObject({ method: 'POST', credentials: 'same-origin', redirect: 'manual' });
    expect(String((f.fetchCalls[0]![1] as { body: unknown }).body)).toBe('accion=ocultar');
    expect(f.calls).toContain('prevent-submit');
  });

  it('el script no escribe HTML ni usa eval', () => {
    expect(read('public/admin-help.js').replace(/\/\/.*$/gm, '')).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|\.style\b/);
  });
});

describe('primera vez', () => {
  it('sin la marca de bienvenida el cartel se dibuja abierto en el Inicio, con "Entendido" como formulario común; con la marca, cerrado', async () => {
    const first = await render(Home, '/admin');
    expect(first).toMatch(/<dialog class="hd-dialog" data-help-dialog aria-labelledby="hd-title" open>/);
    expect(first).toMatch(/<form method="post" action="\/api\/admin\/bienvenida" class="hd-actions" data-help-welcome>\s*<input type="hidden" name="accion" value="ocultar">\s*<button type="submit" class="btn btn-primary hd-ok">Entendido<\/button>\s*<\/form>/);
    for (const cookie of ['welcome=1', '__Host-welcome=1']) {
      // en http://localhost la marca va sin prefijo; con el prefijo en localhost no cuenta
      const html = await render(Home, '/admin', { cookie });
      const opened = /<dialog[^>]* open/.test(html);
      expect([cookie, opened]).toEqual([cookie, cookie === '__Host-welcome=1']);
    }
    // solo el Inicio se abre solo
    for (const [name, page, path] of SCREENS.filter(([n]) => n !== 'inicio')) expect(await render(page, path), name).not.toMatch(/<dialog[^>]* open/);
  });

  it('el POST de "Entendido" (con su cookie __Host-, HttpOnly, Secure, SameSite=Lax y la regla de localhost) está probado en admin-tanda2b.test.ts', () => {
    const t2 = read('tests/admin-tanda2b.test.ts');
    expect(t2).toContain("name: '__Host-welcome', value: '1', options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 365 * 24 * 3600 }");
    expect(t2).toContain("name: 'welcome', value: '1', options: { httpOnly: true, secure: false, sameSite: 'lax'");
  });
});

describe('Inicio limpio', () => {
  it('con cambios: saludo, UNA línea de estado, tres tareas, "Ver lo que ya cargué" y el pie; todo lo demás se fue', async () => {
    await t.pg.exec(`UPDATE site_state SET dirty = true, last_change_at = now()`);
    const html = await render(Home, '/admin');
    const main = /<main[\s\S]*?<\/main>/.exec(html)![0];
    expect(main).toMatch(/^<main id="main" class="adm-main">\s*<h1>Hola<\/h1>\s*<p class="adm-status adm-status--dirty" role="status"><span aria-hidden="true">● <\/span>Hay cambios sin publicar<\/p>/);
    expect(main.match(/class="adm-task"/g)).toHaveLength(3);
    expect(main).not.toContain('Ver cómo queda');
    for (const gone of ['adm-welcome', 'Te damos la bienvenida', 'adm-alert', 'adm-remind', 'Hiciste cambios', 'Publicar en la página', 'Última vez', 'Ayuda']) expect(main, gone).not.toContain(gone);
    expect(main.indexOf('adm-status')).toBeLessThan(main.indexOf('¿Qué querés hacer hoy?'));
    expect(main).toContain('<a href="/admin/ajustes" class="adm-link">Más opciones</a>');
    expect(main).toContain('>Cerrar sesión</button>');
    expect(html.match(/class="adm-status/g)).toHaveLength(1);
  });

  it('la barra de arriba aparece también en el Inicio: "Ver cómo queda" y "Publicar" con punto si hay cambios (abre el cartel; sin JS va a /admin/publicar), apagado si no', async () => {
    await t.pg.exec(`UPDATE site_state SET dirty = true`);
    const dirty = await render(Home, '/admin');
    const header = /<header[\s\S]*?<\/header>/.exec(dirty)![0];
    expect(header).toContain('<a href="/admin/vista-previa?desde=inicio" class="btn btn-ghost">Ver cómo queda</a>');
    expect(header).toContain('<a href="/admin/publicar?desde=inicio" class="btn btn-primary adm-publish" data-publish-open aria-label="Publicar: hay cambios sin publicar">Publicar<span class="adm-dot" aria-hidden="true"></span></a>');
    expect(header).not.toContain('<nav');
    expect(dirty.match(/data-publish-dialog/g)).toHaveLength(1);
    await t.pg.exec(`UPDATE site_state SET dirty = false`);
    const clean = await render(Home, '/admin');
    expect(/<header[\s\S]*?<\/header>/.exec(clean)![0]).toContain('<button type="button" class="btn btn-primary adm-publish" disabled>Publicar</button>');
    expect(clean).not.toContain('data-publish-dialog');
  });

  it('la línea de estado: con cambios, con días y sin cambios', async () => {
    await t.pg.exec(`UPDATE site_state SET dirty = true, last_change_at = now() - interval '2 hours'`);
    expect(await render(Home, '/admin')).toContain('Hay cambios sin publicar</p>');
    await t.pg.exec(`UPDATE site_state SET last_change_at = now() - interval '73 hours'`);
    expect(await render(Home, '/admin')).toContain('Hay cambios sin publicar (desde hace 3 días)</p>');
    await t.pg.exec(`UPDATE site_state SET dirty = false`);
    const clean = await render(Home, '/admin');
    expect(clean).toContain('<p class="adm-status adm-status--ok" role="status">Todo está al día</p>');
    expect(clean).not.toContain('desde hace');
  });

  it('saluda por nombre si la sesión lo trae', async () => {
    expect(await render(Home, '/admin', { locals: { user: { ...user, name: 'Susana' } } })).toContain('<h1>Hola, Susana</h1>');
  });
});

describe('CSP: el chequeo revisa el cartel nuevo', () => {
  it('HelpDialog es parte de las fuentes del panel y el chequeo lo rechaza si trae style, <style> suelto o un script inline', () => {
    const files = panelSourceFiles(new URL('../', import.meta.url).pathname).map((f: string) => f.replace(/^.*?(src\/.*)$/, '$1'));
    expect(files).toContain('src/components/HelpDialog.astro');
    expect(checkPanelBuild({ manifest: { routes: [] }, chunks: {}, sources: { 'src/components/HelpDialog.astro': '<dialog style="a:b"><script is:inline>x()</script><style>p{}</style></dialog>' } })).toHaveLength(3);
    const real = Object.fromEntries(files.filter((f: string) => /HelpDialog|AdminLayout/.test(f)).map((f: string) => [f, read(f)]));
    expect(checkPanelBuild({ manifest: { routes: [] }, chunks: {}, sources: real })).toEqual([]);
  });
});
