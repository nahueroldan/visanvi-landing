// Publicar sin paso de revisar: la página única /admin/publicar (lo que cambió + confirmación), el modal de confirmación,
// las rutas viejas (mirar y confirmar redirigen) y la pantalla de resultado.
// La publicación es la misma `publish()` de siempre (publish.test.ts prueba el cooldown atómico y la promoción de textos).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guard, type GuardContext } from '../src/lib/guard';
import { createSession } from '../src/lib/session';
import { pendingChanges, PUBLISH_SCREENS } from '../src/lib/publish-flow';
import { saveText } from '../src/lib/texts-repo';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import Confirm from '../src/pages/admin/publicar/confirmar.astro';
import Home from '../src/pages/admin/index.astro';
import TextsHome from '../src/pages/admin/textos/index.astro';
import Step1 from '../src/pages/admin/publicar/index.astro';
import Done from '../src/pages/admin/publicar/listo.astro';
import Look from '../src/pages/admin/publicar/mirar.astro';
import Preview from '../src/pages/admin/vista-previa.astro';
import { POST as publishEndpoint } from '../src/pages/api/admin/publish';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });

const ORIGIN = 'https://visanvi.example';
const HOOK = 'https://api.vercel.com/v1/integrations/deploy/prj_x/secret-token-123';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };
const ok = () => vi.fn(async () => new Response('{}', { status: 201 }));

beforeEach(async () => {
  await t.pg.exec(`TRUNCATE site_texts, events, media, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false, last_publish_at = NULL`);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const render = async (page: unknown, path: string, locals: object = { user }) => {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const res = await c.renderToResponse(page as never, { request: new Request(`http://localhost:4321${path}`), locals } as never);
  return { res, html: await res.text() };
};
const visible = (html: string) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const token = () => 'tok' + Math.random().toString(36).slice(2).padEnd(22, 'x');
const dirty = () => t.pg.exec(`UPDATE site_state SET dirty = true, last_change_at = now()`);
const audit = (action: string, entity: string, id: string, at = 'now()') =>
  t.pg.query(`INSERT INTO audit_log (actor, action, entity, entity_id, at) VALUES ('${A}', '${action}', '${entity}', '${id}', ${at})`);
const addEvent = (id: string, title: string) =>
  t.pg.query(`INSERT INTO events (id, type, title, date, start_time, place, status) VALUES ('${id}','taller','${title}','2027-03-20','10:00','Casa','published')`);

async function post(form: Record<string, string> | null, o: { json?: boolean; user?: boolean } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN, ...(o.json ? { accept: 'application/json' } : {}) };
  if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
  return publishEndpoint({
    request: new Request(`${ORIGIN}/api/admin/publish`, { method: 'POST', headers, body: form ? new URLSearchParams(form).toString() : undefined }),
    locals: o.user === false ? {} : { user },
  } as never);
}

describe('página de publicar: esto cambiaste', () => {
  it('sin nada pendiente dice que todo está al día y no ofrece seguir', async () => {
    const { res, html } = await render(Step1, '/admin/publicar');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(visible(html)).toContain('No hay nada para publicar');
    expect(html).not.toContain('action="/api/admin/publish"');
  });

  it('lista las secciones de textos en borrador con su nombre amigable y el botón de confirmar', async () => {
    await saveText(t.db, A, 'hero.subtitle', 'Un subtítulo nuevo');
    await saveText(t.db, A, 'contact.heading', 'Charlemos');
    const { html } = await render(Step1, '/admin/publicar');
    expect(html).toContain('Textos que cambiaste');
    expect(html).toContain('<li>Portada</li>');
    expect(html).toContain('<li>Contacto</li>');
    expect(html).toMatch(/<button type="submit" class="btn btn-primary">Sí, publicar<\/button>/);
    expect(html).toMatch(/<a href="\/admin" class="btn btn-ghost">No, volver<\/a>/);
    expect(html).not.toContain('hero.subtitle'); // nunca las claves internas
  });

  it('con solo `dirty` y sin registro usa el aviso genérico de talleres o fotos', async () => {
    await dirty();
    const { html } = await render(Step1, '/admin/publicar');
    expect(html).toContain('Cambios en talleres o fotos');
    expect(html).toContain('Hay cambios en talleres, ferias o fotos.');
  });

  it('lista por título los talleres y fotos tocados desde el último publicar (y solo esos)', async () => {
    await addEvent('viejo', 'Taller ya publicado');
    await addEvent('t-1', 'Taller de kokedamas');
    await t.pg.query(`INSERT INTO media (id, type, category, src, alt_es, status) VALUES ('f-1','image','macetas','https://x.public.blob.vercel-storage.com/a.webp','Maceta rosa con hojas','published')`);
    await audit('event_create', 'event', 'viejo', `now() - interval '2 hours'`);
    await audit('publish', 'site', 'null', `now() - interval '1 hour'`);
    await audit('event_create', 'event', 't-1');
    await audit('event_update', 'event', 't-1');
    await audit('media_update', 'media', 'f-1');
    await dirty();
    const p = await pendingChanges(t.db);
    expect(p.events).toEqual([{ title: 'Taller de kokedamas', what: 'nuevo' }]);
    expect(p.media).toEqual([{ title: 'Maceta rosa con hojas', what: 'cambiado' }]);
    const { html } = await render(Step1, '/admin/publicar');
    expect(html).toContain('Taller de kokedamas');
    expect(html).toContain('Maceta rosa con hojas');
    expect(html).not.toContain('Taller ya publicado');
    expect(html).not.toContain('Hay cambios en talleres, ferias o fotos.');
  });

  it('el título con HTML se escapa y un elemento borrado después igual figura', async () => {
    await addEvent('t-2', '<img src=x onerror=alert(1)>');
    await audit('event_update', 'event', 't-2');
    await audit('event_delete', 'event', 'ya-no-existe');
    await dirty();
    const { html } = await render(Step1, '/admin/publicar');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x');
    expect(html).toContain('Un taller o feria');
  });

  it('no hay pasos ni "mirar cómo queda" obligatorio: una sola página, con el formulario de un solo uso y sin JavaScript propio', async () => {
    await dirty();
    const { html } = await render(Step1, '/admin/publicar');
    expect(html).not.toMatch(/Paso \d de 3|adm-steps-bar|aria-current="step"|Siguiente: mirar/);
    expect(html).toMatch(/<form method="post" action="\/api\/admin\/publish"[^>]*data-once>/);
    expect(html).toMatch(/name="form_token" value="[A-Za-z0-9_-]{22,}"/);
    expect(html).toContain('Así lo van a ver tus clientas en unos minutos.');
    expect(html).not.toMatch(/\sstyle=|<style/);
    expect([...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1])).toEqual(['/admin.js', '/admin-help.js']); // solo los dos archivos externos del panel
    expect(html.match(/<script/g)).toHaveLength(2);
    const again = (await render(Step1, '/admin/publicar')).html;
    expect(/name="form_token" value="([A-Za-z0-9_-]{22,})"/.exec(again)![1]).not.toBe(/name="form_token" value="([A-Za-z0-9_-]{22,})"/.exec(html)![1]);
    // "Ver cómo queda" sigue existiendo, pero opcional
    expect(html).toMatch(/<a href="\/admin\/vista-previa\?desde=publicar" class="btn btn-ghost">Ver cómo queda<\/a>/);
  });
});

describe('rutas viejas del flujo de 3 pasos', () => {
  it('mirar y confirmar redirigen a /admin/publicar (y sin sesión, al login)', async () => {
    for (const [page, path] of [[Look, '/admin/publicar/mirar'], [Confirm, '/admin/publicar/confirmar']] as const) {
      const r = await render(page, path);
      expect([path, r.res.status, r.res.headers.get('Location')]).toEqual([path, 301, '/admin/publicar']);
      const anon = await render(page, path, {});
      expect(anon.res.headers.get('Location'), path).toBe('/api/auth/login');
    }
  });

  it('ningún archivo del panel enlaza a los pasos viejos ni conserva PublishSteps', () => {
    for (const f of ['src/layouts/AdminLayout.astro', 'src/components/PreviewBar.astro', 'src/components/AdminNote.astro', 'src/pages/admin/publicar/listo.astro', 'src/pages/admin/publicar/index.astro', 'src/pages/admin/index.astro']) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/publicar\/(mirar|confirmar)|PublishSteps|desde=publicar/);
    }
    expect(existsSync(new URL('../src/components/PublishSteps.astro', import.meta.url))).toBe(false);
  });
});

describe('modal "¿Publicamos los cambios?"', () => {
  const modalOf = (html: string) => /<dialog[\s\S]*?<\/dialog>/.exec(html)?.[0] ?? '';

  it('con cambios, el inicio, el inicio de textos y la vista previa traen el mismo <dialog> y el botón es un enlace a /admin/publicar (sin JS)', async () => {
    await saveText(t.db, A, 'hero.subtitle', 'Algo nuevo');
    await dirty();
    for (const [page, path] of [[Home, '/admin'], [TextsHome, '/admin/textos'], [Preview, '/admin/vista-previa']] as const) {
      const { html } = await render(page, path);
      const m = modalOf(html);
      expect(m, path).toMatch(/^<dialog class="pm-dialog" data-publish-dialog aria-labelledby="pm-title" aria-describedby="pm-when">/);
      expect(m, path).toContain('¿Publicamos los cambios?');
      expect(m, path).toContain('<li>Textos: Portada</li>');
      expect(m, path).toContain('Así lo van a ver tus clientas en unos minutos.');
      expect(m, path).toMatch(/<form method="post" action="\/api\/admin\/publish" class="pm-body">/);
      expect(m, path).not.toContain('data-once'); // un aviso del navegador al salir no puede dejar "Sí, publicar" apagado
      expect(m, path).toMatch(/name="form_token" value="[A-Za-z0-9_-]{22,}"/);
      expect(m, path).toContain('>Sí, publicar</button>');
      expect(m, path).toContain('data-publish-close>No, volver</button>');
      expect(html.match(/<dialog[^>]*data-publish-dialog/g), path).toHaveLength(1);
      // el inicio y la vista previa traen el botón largo; las pantallas de edición, el "Publicar" corto de la barra de arriba
      expect(html, path).toMatch(/<a href="\/admin\/publicar(?:\?desde=[a-z-]+)?" class="btn btn-primary(?: adm-publish| pv-publish)?" data-publish-open[^>]*>Publicar(?: en la página|<span class="(?:adm|pv)-dot")/);
      expect(html, path).toContain('<script src="/admin-publish.js" defer>');
      expect(html, path).not.toMatch(/Revisar y publicar|Terminé, quiero|Sí, publicar ahora/);
    }
  });

  it('sin cambios no hay modal ni botón de publicar', async () => {
    for (const [page, path] of [[Home, '/admin'], [TextsHome, '/admin/textos'], [Preview, '/admin/vista-previa']] as const) {
      const { html } = await render(page, path);
      expect(html, path).not.toContain('data-publish-dialog');
      expect(html, path).not.toContain('data-publish-open');
    }
  });

  it('el título de un taller con HTML se escapa dentro del modal', async () => {
    await addEvent('t-9', '<img src=x onerror=alert(1)>');
    await audit('event_update', 'event', 't-9');
    await dirty();
    const m = modalOf((await render(TextsHome, '/admin/textos')).html);
    expect(m).not.toContain('<img src=x');
    expect(m).toContain('&lt;img src=x');
  });

  // El script corre contra un <dialog> falso: abre con el botón, enfoca "No, volver", cierra con el botón y devuelve el foco.
  it('public/admin-publish.js abre con showModal, cierra y devuelve el foco; sin showModal no toca nada', () => {
    const run = (hasModal: boolean) => {
      const listeners: Record<string, ((e: any) => void)[]> = {};
      const calls: string[] = [];
      const on = (o: Record<string, ((e: any) => void)[]>) => (type: string, fn: (e: any) => void) => { (o[type] ??= []).push(fn); };
      const closeBtn = { addEventListener: on(listeners), focus: () => calls.push('focus-volver') };
      const dl: Record<string, ((e: any) => void)[]> = {};
      const dialog: any = { open: false, addEventListener: on(dl), querySelector: (s: string) => (s.includes('data-publish-close') ? closeBtn : null), close() { this.open = false; calls.push('close'); dl.close?.forEach((f) => f({})); } };
      if (hasModal) dialog.showModal = () => { dialog.open = true; calls.push('showModal'); };
      const ol: Record<string, ((e: any) => void)[]> = {};
      const opener: any = { addEventListener: on(ol), focus: () => calls.push('focus-opener') };
      const doc: any = { querySelector: () => dialog, querySelectorAll: () => [opener], contains: () => true };
      vm.runInContext(readFileSync(new URL('../public/admin-publish.js', import.meta.url), 'utf8'), vm.createContext({ document: doc }));
      return { calls, click: () => { const e = { preventDefault: () => calls.push('prevent'), currentTarget: opener }; ol.click?.forEach((f) => f(e)); }, closeBtn: listeners, ol };
    };
    const ok = run(true);
    ok.click();
    expect(ok.calls).toEqual(['prevent', 'showModal', 'focus-volver']);
    ok.closeBtn.click!.forEach((f) => f({}));
    expect(ok.calls.slice(-2)).toEqual(['close', 'focus-opener']);
    expect(Object.keys(run(false).ol)).toEqual([]); // sin <dialog> nativo el botón sigue siendo un enlace común
  });
});

describe('POST /api/admin/publish desde la confirmación', () => {
  beforeEach(() => { vi.stubEnv('DEPLOY_HOOK_URL', HOOK); });

  it('publica una vez, promueve los textos y va a la pantalla de resultado; el mismo token no vuelve a publicar', async () => {
    await saveText(t.db, A, 'hero.subtitle', 'Subtítulo para publicar');
    const f = ok();
    vi.stubGlobal('fetch', f);
    const tk = token();
    const res = await post({ form_token: tk });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/publicar/listo?r=ok');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(f).toHaveBeenCalledOnce();
    const row = (await t.db.query<{ published: unknown; has_draft: boolean }>(`SELECT published, has_draft FROM site_texts WHERE key = 'hero.subtitle'`))[0]!;
    expect(row).toEqual({ published: 'Subtítulo para publicar', has_draft: false });
    // doble toque o recarga del envío: mismo token
    expect((await post({ form_token: tk })).headers.get('Location')).toBe('/admin/publicar/listo?r=repetido');
    expect(f).toHaveBeenCalledOnce();
  });

  it('dentro del cooldown avisa "espera" y no llama al hook; con otro token también', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    await dirty();
    expect((await post({ form_token: token() })).headers.get('Location')).toBe('/admin/publicar/listo?r=ok');
    await dirty();
    expect((await post({ form_token: token() })).headers.get('Location')).toBe('/admin/publicar/listo?r=espera');
    expect(f).toHaveBeenCalledOnce();
  });

  it('hook que falla: "fallo", los cambios siguen pendientes y se puede reintentar con otro token', async () => {
    await dirty();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    expect((await post({ form_token: token() })).headers.get('Location')).toBe('/admin/publicar/listo?r=fallo');
    expect((await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty).toBe(true);
    vi.stubGlobal('fetch', ok());
    expect((await post({ form_token: token() })).headers.get('Location')).toBe('/admin/publicar/listo?r=ok');
  });

  it('hook que no responde (red) también es "fallo"', async () => {
    await dirty();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    expect((await post({ form_token: token() })).headers.get('Location')).toBe('/admin/publicar/listo?r=fallo');
  });

  it('sin hook configurado: "sin_hook"; sin nada pendiente: "nada"', async () => {
    await dirty();
    vi.stubEnv('DEPLOY_HOOK_URL', '');
    expect((await post({ form_token: token() })).headers.get('Location')).toBe('/admin/publicar/listo?r=sin_hook');
    vi.stubEnv('DEPLOY_HOOK_URL', HOOK);
    await t.pg.exec('UPDATE site_state SET dirty = false');
    vi.stubGlobal('fetch', ok());
    expect((await post({ form_token: token() })).headers.get('Location')).toBe('/admin/publicar/listo?r=nada');
  });

  it('un token mal formado es 400 y no publica; sin token se mantiene el comportamiento de siempre', async () => {
    await dirty();
    const f = ok();
    vi.stubGlobal('fetch', f);
    for (const bad of ['corto', 'x'.repeat(65), 'con espacios y símbolos!!!!!!', '']) {
      expect((await post({ form_token: bad })).status, bad).toBe(400);
    }
    expect(f).not.toHaveBeenCalled();
    expect((await post(null)).headers.get('Location')).toBe('/admin?p=ok');
  });

  it('sin usuario: 401 y no llama al hook', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    expect((await post({ form_token: token() }, { user: false })).status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('pantalla de resultado', () => {
  const FORBIDDEN = /\b(vercel|deploy|hook|token|base de datos|borradores?|estado|error 5\d\d)\b/i;

  it('éxito: título grande, "Ver la página" en pestaña nueva con noopener y "Volver al inicio"', async () => {
    const { res, html } = await render(Done, '/admin/publicar/listo?r=ok');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(html).toContain('<h1>Listo. En unos minutos lo vas a ver en la página</h1>');
    expect(html).toMatch(/<a href="\/" class="btn btn-primary" target="_blank" rel="noopener noreferrer"[^>]*>Ver la página<\/a>/);
    expect(html).toMatch(/<a href="\/admin" class="btn btn-ghost">Volver al inicio<\/a>/);
    expect(html).toContain('role="status"');
  });

  it('cada resultado se lee sin jerga, con voseo y con el botón de ayuda por WhatsApp', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', '5491100001234');
    for (const k of Object.keys(PUBLISH_SCREENS)) {
      const { html } = await render(Done, `/admin/publicar/listo?r=${k}`);
      expect(visible(html), k).not.toMatch(FORBIDDEN);
      expect(html, k).toContain('href="https://wa.me/5491100001234');
      expect(html.match(/<h1/g), k).toHaveLength(1);
      expect(html, k).toContain('Volver al inicio');
      if (!PUBLISH_SCREENS[k]!.ok) expect(html, k).not.toContain('Ver la página');
    }
    const wait = visible((await render(Done, '/admin/publicar/listo?r=espera')).html);
    expect(wait).toContain('Ya publicaste hace un momento');
    expect(wait).toContain('Esperá un par de minutos');
    expect((await render(Done, '/admin/publicar/listo?r=espera')).html).toContain('role="alert"');
    expect((await render(Done, '/admin/publicar/listo?r=fallo')).html).toMatch(/<a href="\/admin\/publicar" class="btn btn-primary">Probar de nuevo<\/a>/);
  });

  it('la clave sale de una lista: valores raros o texto inventado en la URL no se muestran y van al inicio', async () => {
    for (const q of ['', '?r=', '?r=<script>alert(1)</script>', '?r=__proto__', '?r=constructor', '?r=OK', '?r=ok%2f..', '?r=hola']) {
      const { res, html } = await render(Done, `/admin/publicar/listo${q}`);
      expect(res.status, q).toBe(302);
      expect(res.headers.get('Location'), q).toBe('/admin');
      expect(html, q).toBe('');
    }
  });

  it('sin usuario las pantallas redirigen al login', async () => {
    for (const [page, path] of [[Step1, '/admin/publicar'], [Look, '/admin/publicar/mirar'], [Confirm, '/admin/publicar/confirmar'], [Done, '/admin/publicar/listo?r=ok']] as const) {
      const { res } = await render(page, path, {});
      expect(res.status, path).toBe(302);
      expect(res.headers.get('Location'), path).toBe('/api/auth/login');
    }
  });
});

describe('guard: acceso a los pasos y al POST', () => {
  const env = { ADMIN_EMAILS: A };
  const now = new Date('2026-12-13T12:00:00Z');
  async function run(path: string, o: { method?: string; origin?: string | null; token?: string; pattern?: string; accept?: string } = {}) {
    const method = o.method ?? 'GET';
    const url = new URL(ORIGIN + path);
    const headers: Record<string, string> = {};
    if (o.origin !== null && (o.origin !== undefined || method !== 'GET')) headers.origin = o.origin ?? ORIGIN;
    if (o.accept) headers.accept = o.accept;
    const jar = fakeJar(o.token ? { '__Host-session': o.token } : {});
    const ctx: GuardContext = { request: new Request(url, { method, headers }), url, routePattern: o.pattern, cookies: jar.jar, locals: {} };
    const next = vi.fn(async () => new Response('ok'));
    const response = await guard(ctx, { db: t.db, env, now: () => now }, next);
    return { response, next };
  }

  it('sin sesión: las pantallas redirigen al login y el POST es 401 (JSON) sin llegar al endpoint', async () => {
    for (const [p, pattern] of [['/admin/publicar', '/admin/publicar'], ['/admin/publicar/mirar', '/admin/publicar/mirar'], ['/admin/publicar/confirmar', '/admin/publicar/confirmar'], ['/admin/publicar/listo?r=ok', '/admin/publicar/listo']] as const) {
      const { response, next } = await run(p, { pattern });
      expect([p, response.status]).toEqual([p, 302]);
      expect(response.headers.get('Location')).toBe(`/api/auth/login?desde=${encodeURIComponent(p)}`);
      expect(next).not.toHaveBeenCalled();
    }
    const r = await run('/api/admin/publish', { method: 'POST', pattern: '/api/admin/publish' });
    expect(r.response.status).toBe(401);
    expect(r.next).not.toHaveBeenCalled();
  });

  it('Origin cruzado o ausente en el POST es 403, aun con sesión válida', async () => {
    const s = await createSession(t.db, A, now);
    for (const origin of ['https://evil.example', 'null', null]) {
      const { response, next } = await run('/api/admin/publish', { method: 'POST', origin, token: s.token, pattern: '/api/admin/publish', accept: 'application/json' });
      expect([String(origin), response.status]).toEqual([String(origin), 403]);
      expect(next).not.toHaveBeenCalled();
    }
    const good = await run('/api/admin/publish', { method: 'POST', token: s.token, pattern: '/api/admin/publish' });
    expect(good.next).toHaveBeenCalledOnce();
  });

  it('con sesión pasan las pantallas; los rastros de evasión son 400', async () => {
    const s = await createSession(t.db, A, now);
    expect((await run('/admin/publicar/mirar', { token: s.token, pattern: '/admin/publicar/mirar' })).next).toHaveBeenCalledOnce();
    for (const p of ['/admin/publicar%2f..', '/admin/publicar%2e', '/admin/publicar%25', '/admin/publicar%5c']) {
      const { response, next } = await run(p, { token: s.token, pattern: '/admin/publicar' });
      expect([p, response.status]).toEqual([p, 400]);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it('el rate limit de mutaciones sigue valiendo para el POST de publicar', async () => {
    const s = await createSession(t.db, A, now);
    let last = 0;
    for (let i = 0; i < 62; i++) last = (await run('/api/admin/publish', { method: 'POST', token: s.token, pattern: '/api/admin/publish' })).response.status;
    expect(last).toBe(429);
  });
});
