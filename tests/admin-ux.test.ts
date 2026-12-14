// UX del panel para quienes lo usan desde el celular (tanda 1): ayuda por WhatsApp, vocabulario sin jerga, inicio por
// tareas, "← Volver" en cada pantalla, confirmaciones sin JavaScript y CSS de lectura y toque.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { helpLink, helpMessage, helpPhone, HELP_BUTTON, HELP_FALLBACK, lettersLeft } from '../src/lib/admin-help';
import { EVENT_MESSAGES, MEDIA_MESSAGES, PUBLISH_MESSAGES, TEXT_MESSAGES } from '../src/lib/admin-http';
import { recordCronRun } from '../src/lib/cron-run';
import { guard, type GuardContext } from '../src/lib/guard';
import { errorPage, problem } from '../src/lib/http';
import { defaultText, fieldSlug, SECTIONS, screensOf } from '../src/lib/editable-texts';
import { createSession } from '../src/lib/session';
import { editList, saveText } from '../src/lib/texts-repo';
import { fakeJar } from './helpers/http';
import { withoutPreview } from './helpers/live';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import PreviewBar from '../src/components/PreviewBar.astro';
import TextFieldCard from '../src/components/TextFieldCard.astro';
import Ajustes from '../src/pages/admin/ajustes.astro';
import EditEvent from '../src/pages/admin/eventos/[id].astro';
import EventsIndex from '../src/pages/admin/eventos/index.astro';
import NewEvent from '../src/pages/admin/eventos/nuevo.astro';
import EditMedia from '../src/pages/admin/galeria/[id].astro';
import MediaIndex from '../src/pages/admin/galeria/index.astro';
import NewMedia from '../src/pages/admin/galeria/nueva.astro';
import Home from '../src/pages/admin/index.astro';
import CloseAll from '../src/pages/admin/sesiones/cerrar-todas.astro';
import PublishConfirm from '../src/pages/admin/publicar/confirmar.astro';
import PublishStep1 from '../src/pages/admin/publicar/index.astro';
import PublishDone from '../src/pages/admin/publicar/listo.astro';
import PublishLook from '../src/pages/admin/publicar/mirar.astro';
import TextField from '../src/pages/admin/textos/[seccion]/[campo].astro';
import TextSection from '../src/pages/admin/textos/[seccion].astro';
import TextsIndex from '../src/pages/admin/textos/index.astro';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE site_texts, events, media, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false, last_publish_at = NULL`);
  vi.unstubAllEnvs();
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'vercel_blob_rw_abc123_secretsecret');
});

const ORIGIN = 'https://visanvi.example';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };
const FAKE_PHONE = '5491100001234'; // número inventado para los tests

const render = async (page: unknown, path: string, o: { params?: Record<string, string>; locals?: object } = {}) => {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const res = await c.renderToResponse(page as never, { request: new Request(`http://localhost:4321${path}`), params: o.params, locals: o.locals ?? { user } } as never);
  return { res, html: await res.text() };
};

// Lo que ve una persona: sin scripts ni estilos, con los textos accesibles de los atributos y sin lo que ella misma escribió.
const visible = (html: string) =>
  html
    .replace(/<(script|style|textarea)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, (tag) => ` ${[...tag.matchAll(/\s(?:aria-label|alt|title|placeholder)="([^"]*)"/g)].map((m) => m[1]).join(' ')} `)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
const FORBIDDEN = /\b(borradores?|estado|papelera|caracteres|token|vercel|deploy|base de datos|mp4|webm|px|slug|rev)\b/i;
const expectClean = (what: string, html: string) => {
  const text = visible(html);
  const hit = FORBIDDEN.exec(text);
  expect(hit ? `${what}: "${hit[0]}" en ...${text.slice(Math.max(0, hit.index - 60), hit.index + 60)}...` : null).toBeNull();
};

const BLOB = 'https://abc123.public.blob.vercel-storage.com';
async function seed() {
  await t.pg.query(
    `INSERT INTO events (id, type, title, date, start_time, place, status) VALUES
     ('t-1','taller','Taller de kokedamas','2027-03-20','10:00','Casa','draft'),
     ('t-2','feria','Feria de primavera','2027-03-21','11:00','Plaza','published'),
     ('t-3','taller','Sacado','2027-03-22','11:00','Plaza','deleted')`,
  );
  await t.pg.query(`UPDATE events SET deleted_at = now() WHERE id = 't-3'`);
  await t.pg.query(
    `INSERT INTO media (id, type, category, src, thumb_src, poster, alt_es, caption, status, width, height) VALUES
     ('foto-1','image','macetas','${BLOB}/media/img/a.webp','${BLOB}/media/thumb/a.webp',NULL,'Maceta rosa con hojas','Maceta rosa','draft',800,600),
     ('video-1','video','taller','${BLOB}/media/video/b.mp4',NULL,'${BLOB}/media/poster/b.webp','Un taller en marcha',NULL,'published',800,600)`,
  );
  await saveText(t.db, A, 'hero.subtitle', 'Un subtítulo nuevo');
  await editList(t.db, A, 'clients', { op: 'add', fields: { quote: 'Me encantó', name: 'Lucía', detail: 'Macetas' } });
  await t.pg.exec(`UPDATE site_state SET dirty = true`);
}

/** Todas las pantallas del panel con datos de verdad (y con cambios sin publicar). */
async function screens(): Promise<Record<string, { html: string; back: string | null }>> {
  const out: Record<string, { html: string; back: string | null }> = {};
  const add = async (name: string, page: unknown, path: string, back: string | null, params?: Record<string, string>) => { out[name] = { html: (await render(page, path, { params })).html, back }; };
  await add('inicio', Home, '/admin', null);
  await add('textos', TextsIndex, '/admin/textos', '/admin');
  for (const s of SECTIONS) await add(`textos/${s.id}`, TextSection, `/admin/textos/${s.id}`, '/admin/textos', { seccion: s.id });
  for (const s of SECTIONS) for (const f of screensOf(s.id)) await add(`textos/${s.id}/${fieldSlug(f)}`, TextField, `/admin/textos/${s.id}/${fieldSlug(f)}`, `/admin/textos/${s.id}`, { seccion: s.id, campo: fieldSlug(f) });
  await add('publicar/1', PublishStep1, '/admin/publicar', '/admin');
  await add('publicar/2', PublishLook, '/admin/publicar/mirar', '/admin/publicar');
  await add('publicar/3', PublishConfirm, '/admin/publicar/confirmar', '/admin/publicar/mirar');
  for (const k of ['ok', 'nada', 'espera', 'sin_hook', 'fallo', 'repetido']) await add(`publicar/listo ${k}`, PublishDone, `/admin/publicar/listo?r=${k}`, null);
  await add('eventos', EventsIndex, '/admin/eventos', '/admin');
  await add('eventos/nuevo', NewEvent, '/admin/eventos/nuevo', '/admin/eventos');
  await add('eventos/editar', EditEvent, '/admin/eventos/t-1', '/admin/eventos', { id: 't-1' });
  await add('galeria', MediaIndex, '/admin/galeria', '/admin');
  await add('galeria/nueva', NewMedia, '/admin/galeria/nueva', '/admin/galeria');
  await add('galeria/editar foto', EditMedia, '/admin/galeria/foto-1', '/admin/galeria', { id: 'foto-1' });
  await add('galeria/editar video', EditMedia, '/admin/galeria/video-1', '/admin/galeria', { id: 'video-1' });
  await add('ajustes', Ajustes, '/admin/ajustes', '/admin');
  await add('cerrar-todas', CloseAll, '/admin/sesiones/cerrar-todas', '/admin/ajustes');
  return out;
}

describe('ayuda por WhatsApp (ADMIN_HELP_WHATSAPP)', () => {
  it('el número se lee con solo dígitos y un valor raro cuenta como "sin ayuda"', () => {
    expect(helpPhone({ ADMIN_HELP_WHATSAPP: FAKE_PHONE })).toBe(FAKE_PHONE);
    expect(helpPhone({ ADMIN_HELP_WHATSAPP: '+54 9 11 0000-1234' })).toBe('5491100001234');
    for (const v of [undefined, '', 'hola', '123']) expect(helpPhone({ ADMIN_HELP_WHATSAPP: v }), String(v)).toBeNull();
    expect(helpLink({}, 'Inicio')).toBeNull();
  });

  it('el enlace es de wa.me, con el mensaje precargado y el nombre de la pantalla', () => {
    const link = helpLink({ ADMIN_HELP_WHATSAPP: FAKE_PHONE }, 'Cambiar un texto')!;
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe(`https://wa.me/${FAKE_PHONE}`);
    expect(url.searchParams.get('text')).toBe('Hola, necesito ayuda con el panel. Estoy en: Cambiar un texto');
    expect(helpMessage('Inicio')).toBe('Hola, necesito ayuda con el panel. Estoy en: Inicio');
  });

  it('con la variable, TODAS las pantallas llevan el botón: nueva pestaña, rel seguro, nombre claro y 56 px', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', FAKE_PHONE);
    await seed();
    const all = await screens();
    for (const [name, { html }] of Object.entries(all)) {
      const a = [...html.matchAll(/<a [^>]*adm-help-btn[^>]*>[^<]*<\/a>/g)].map((m) => m[0]);
      expect(a, name).toHaveLength(1);
      expect(a[0], name).toContain(`href="https://wa.me/${FAKE_PHONE}?text=`);
      expect(a[0], name).toContain('target="_blank"');
      expect(a[0], name).toContain('rel="noopener noreferrer"');
      expect(a[0], name).toContain(`aria-label="${HELP_BUTTON} (se abre en otra ventana)"`);
      expect(a[0], name).toContain(`>${HELP_BUTTON}</a>`);
      expect(html, name).not.toContain(HELP_FALLBACK);
    }
    // el mensaje dice en qué pantalla está
    expect(decodeURIComponent(/wa\.me\/\d+\?text=([^"]*)"/.exec(all.inicio!.html)![1]!)).toBe('Hola, necesito ayuda con el panel. Estoy en: Inicio');
    expect(decodeURIComponent(/wa\.me\/\d+\?text=([^"]*)"/.exec(all.textos!.html)![1]!)).toContain('Estoy en: Cambiar un texto');
    const css = readFileSync(new URL('../src/layouts/AdminLayout.astro', import.meta.url), 'utf8');
    expect(css).toMatch(/\.adm-main \.btn \{[^}]*min-height: 56px/);
    expect(css).toMatch(/\.adm-main \.adm-help-btn \{[^}]*width: 100%/);
  });

  it('sin la variable muestra el texto y ningún enlace a wa.me', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', '');
    await seed();
    for (const [name, { html }] of Object.entries(await screens())) {
      expect(html, name).toContain('Si necesitás ayuda, avisale a quien te armó la página.');
      expect(withoutPreview(html), name).not.toContain('wa.me'); // la tarjeta "Así se va a ver" trae los enlaces del sitio
      expect(html, name).not.toContain('adm-help-btn');
    }
  });

  it('las páginas de error también ofrecen ayuda (con y sin variable) y no escapan mal el mensaje', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', FAKE_PHONE);
    const withHelp = await errorPage(503, 'El panel todavía no está listo', 'Avisale a quien te armó la página.', { href: '/admin', label: '← Volver al inicio' }).text();
    expect(withHelp).toContain(`href="https://wa.me/${FAKE_PHONE}?text=`);
    expect(withHelp).toContain('rel="noopener noreferrer"');
    vi.stubEnv('ADMIN_HELP_WHATSAPP', '');
    const without = await errorPage(500, 'x', 'y').text();
    expect(without).toContain(HELP_FALLBACK);
    expect(without).not.toContain('wa.me');
  });
});

describe('vocabulario sin jerga', () => {
  it('ninguna pantalla muestra borrador, estado, papelera, caracteres, token, Vercel, deploy, base de datos, mp4, webm, px, slug ni rev', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', FAKE_PHONE);
    await seed();
    await recordCronRun(t.db, { purged: { events: 1, media: 2, orphan_blobs: 1, rate_limits: 1, sessions: 2, form_tokens: 3, audit_log: 1, blob_errors: 1 }, purge_ok: true, publish: 'not_configured' });
    for (const [name, { html }] of Object.entries(await screens())) expectClean(name, html);
  });

  it('tampoco con la base apagada, con los mensajes de resultado, los errores del formulario ni sin subida configurada', async () => {
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', '');
    h.db = null;
    try {
      for (const [name, page, path] of [['inicio', Home, '/admin'], ['eventos', EventsIndex, '/admin/eventos'], ['galeria', MediaIndex, '/admin/galeria'], ['nueva', NewMedia, '/admin/galeria/nueva'], ['textos', TextsIndex, '/admin/textos'], ['ajustes', Ajustes, '/admin/ajustes']] as const) {
        const { html } = await render(page, path);
        expectClean(`${name} sin base`, html);
        if (name !== 'ajustes' && name !== 'nueva') expect(html, name).toContain('Avisale a quien te armó la página');
      }
    } finally { h.db = t.db; }
    await seed();
    for (const [k] of Object.entries(EVENT_MESSAGES)) expectClean(`evento ?ok=${k}`, (await render(EventsIndex, `/admin/eventos?ok=${k}`)).html);
    for (const [k] of Object.entries(MEDIA_MESSAGES)) expectClean(`foto ?ok=${k}`, (await render(MediaIndex, `/admin/galeria?ok=${k}`)).html);
    for (const [k] of Object.entries(TEXT_MESSAGES)) expectClean(`texto ?ok=${k}`, (await render(TextSection, `/admin/textos/portada?ok=${k}`, { params: { seccion: 'portada' } })).html);
    for (const [k] of Object.entries(PUBLISH_MESSAGES)) expectClean(`publicar ?p=${k}`, (await render(Home, `/admin?p=${k}`)).html);
  });

  it('páginas de error: sin jerga y con "No pasa nada" donde corresponde', async () => {
    for (const status of [400, 401, 403, 404, 429, 500, 503]) {
      const res = problem(new Request(`${ORIGIN}/x`, { headers: { accept: 'text/html' } }), status);
      const html = await res.text();
      expectClean(`error ${status}`, html);
      expect(html, String(status)).toContain('<a class="btn" href=');
    }
    const lost = await problem(new Request(`${ORIGIN}/x`, { headers: { accept: 'text/html' } }), 401).text();
    expect(lost).toContain('Tu sesión se cerró');
    expect(lost).toContain('Lo que escribiste no se guardó: copialo antes de entrar de nuevo');
    expect(lost).toContain('href="/api/auth/login"');
  });

  it('el nombre nuevo de cada cosa está donde corresponde', async () => {
    await seed();
    const all = await screens();
    const text = (k: string) => visible(all[k]!.html);
    expect(text('textos')).toContain('Cambiar un texto');
    expect(text('eventos')).toContain('Talleres y ferias');
    expect(text('galeria')).toContain('Fotos y videos');
    expect(text('eventos/nuevo')).toContain('¿Mostrar en la página?');
    expect(all['eventos/nuevo']!.html).toMatch(/<input type="radio" id="f-status" name="status" value="published" checked><span>Sí<\/span>[\s\S]*<input type="radio" id="f-status-draft" name="status" value="draft"><span>Todavía no<\/span>/);
    expect(text('galeria/editar foto')).toContain('¿De qué es?');
    expect(text('galeria/editar foto')).toContain('Contá qué se ve en la foto');
    expect(text('galeria/editar foto')).toContain('Ej.: maceta pintada a mano con flores rosas');
    expect(text('galeria/editar foto')).toContain('Mientras más chico el número, más arriba');
    expect(text('galeria')).toContain('Sacar de la página');
    expect(text('galeria')).toContain('No mostrar por ahora');
    expect(text('textos/clientes')).toContain('De muestra');
    expect(text('textos/preguntas')).toContain('Falta revisar');
    // "Orden 3" ya no se muestra en la lista
    expect(text('galeria')).not.toMatch(/Orden \d/);
  });

  it('el contador habla de letras', () => {
    expect(lettersLeft(60, 100)).toBe('Te quedan 40 letras.');
    expect(lettersLeft(120, 100)).toBe('Se pasó por 20 letras. Sacá un poco y listo.');
    expect(lettersLeft(99, 100)).toBe('Te quedan 1 letra.');
    expect(lettersLeft(100, 100)).toBe('Llegaste al máximo de letras.');
    expect(readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8')).toContain('Se pasó por');
    expect(readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8')).not.toContain('caracteres');
  });
});

describe('inicio por tareas', () => {
  it('con cambios: saludo sin correo, "¿Qué querés hacer hoy?", los cuatro botones, la tarjeta con lo cambiado y UN solo "Revisar y publicar"', async () => {
    await seed();
    const { html } = await render(Home, '/admin');
    expect(html).toContain('<h1>Hola</h1>');
    expect(html).not.toContain('ana@example.com');
    expect(html).toContain('¿Qué querés hacer hoy?');
    for (const [title, hint, href] of [['Cambiar un texto', 'Títulos, frases y botones', '/admin/textos'], ['Subir una foto o video', 'Desde tu celular', '/admin/galeria/nueva'], ['Agregar un taller o feria', 'Con día, hora y lugar', '/admin/eventos/nuevo'], ['Ver cómo queda', 'Así lo ven tus clientas', '/admin/vista-previa']] as const) {
      expect(html).toContain(`<a href="${href}" class="adm-task"><strong>${title}</strong><span>${hint}</span></a>`);
    }
    expect(html).toContain('Ver lo que ya cargué');
    expect(html).toContain('<strong>Talleres y ferias</strong>');
    expect(html).toContain('<strong>Fotos y videos</strong>');
    const card = /<section class="adm-alert"[\s\S]*?<\/section>/.exec(html)![0];
    expect(card).toContain('Hiciste cambios que todavía NO se ven en la página');
    expect(card).toContain('<li>Portada</li>');
    expect(card).toContain('<li>Clientes</li>');
    expect(card).toContain('También puede haber cambios en talleres o fotos.');
    expect(html.match(/Revisar y publicar/g)).toHaveLength(1);
    expect(html).not.toContain('Todo está al día');
    expect(html).not.toContain('Limpieza automática');
    expect(html).not.toContain('Sesiones');
  });

  it('solo cambios de talleres o fotos: lo dice sin inventar secciones', async () => {
    await t.pg.exec(`UPDATE site_state SET dirty = true`);
    const { html } = await render(Home, '/admin');
    expect(html).toContain('Hay cambios en talleres o fotos.');
    expect(html).not.toContain('Textos con cambios');
  });

  it('sin cambios: "Todo está al día" y ningún botón de publicar', async () => {
    const { html } = await render(Home, '/admin');
    expect(html).toContain('Todo está al día. Lo que ves en la página es lo último que guardaste.');
    expect(html).not.toContain('Revisar y publicar');
    expect(html).not.toContain('Hiciste cambios');
  });

  it('saluda por nombre solo si la sesión lo trae (nunca muestra el correo)', async () => {
    expect((await render(Home, '/admin', { locals: { user: { ...user, name: 'Susana López' } } })).html).toContain('<h1>Hola, Susana López</h1>');
    expect((await render(Home, '/admin', { locals: { user } })).html).toContain('<h1>Hola</h1>');
  });

  it('"Más opciones" y "Cerrar sesión" van al final y apartados; la barra es solo "Inicio" con aria-current', async () => {
    const { html } = await render(Home, '/admin');
    expect(html).toMatch(/<a href="\/admin\/ajustes" class="adm-link">Más opciones<\/a>/);
    expect(html).toMatch(/<form method="post" action="\/api\/auth\/logout"[^>]*>\s*<button type="submit" class="btn btn-ghost">Cerrar sesión<\/button>/);
    expect(html.indexOf('adm-foot')).toBeGreaterThan(html.indexOf('Ver lo que ya cargué'));
    const nav = /<nav[\s\S]*?<\/nav>/.exec(html)![0];
    expect(nav).toBe('<nav class="adm-nav" aria-label="Menú"><a href="/admin" class="adm-home" aria-current="page">Inicio</a></nav>');
  });
});

describe('/admin/ajustes ("Más opciones")', () => {
  it('lleva la limpieza automática y las dos formas de cerrar sesiones, con confirmación para las propias', async () => {
    await recordCronRun(t.db, { purged: { events: 0, media: 0, orphan_blobs: 0, rate_limits: 0, sessions: 1, form_tokens: 0, audit_log: 0, blob_errors: 0 }, purge_ok: true, publish: 'published' });
    const { res, html } = await render(Ajustes, '/admin/ajustes');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(html).toContain('<h1>Más opciones</h1>');
    expect(html).toContain('Limpieza automática');
    expect(html).toContain('1 sesión vencida');
    expect(html).toMatch(/<details class="adm-confirm">\s*<summary>Cerrar todas mis sesiones<\/summary>[\s\S]*?<form method="post" action="\/api\/admin\/sessions\/revoke-all"[\s\S]*?Sí, cerrar todas mis sesiones/);
    expect(html).toMatch(/<a href="\/admin\/sesiones\/cerrar-todas" class="btn btn-ghost">Cerrar las sesiones de todas<\/a>/);
    expect(html).not.toMatch(/<form[^>]*action="\/api\/admin\/sessions\/revoke-all-global"/);
  });

  it('sin sesión redirige al login', async () => {
    const r = await render(Ajustes, '/admin/ajustes', { locals: {} });
    expect(r.res.status).toBe(302);
    expect(r.res.headers.get('Location')).toBe('/api/auth/login');
  });

  it('el guard la protege: sin sesión 302 al login (sin llegar a la página) y con sesión pasa', async () => {
    const env = { ADMIN_EMAILS: A };
    const now = new Date('2026-12-13T12:00:00Z');
    const go = async (token?: string) => {
      const url = new URL(`${ORIGIN}/admin/ajustes`);
      const ctx: GuardContext = { request: new Request(url, { method: 'GET' }), url, routePattern: '/admin/ajustes', cookies: fakeJar(token ? { '__Host-session': token } : {}).jar, locals: {} };
      const next = vi.fn(async () => new Response('ok'));
      return { response: await guard(ctx, { db: t.db, env, now: () => now }, next), next };
    };
    const anon = await go();
    expect(anon.response.status).toBe(302);
    expect(anon.response.headers.get('Location')).toBe('/api/auth/login');
    expect(anon.next).not.toHaveBeenCalled();
    const s = await createSession(t.db, A, now);
    const logged = await go(s.token);
    expect(logged.response.status).toBe(200);
    expect(logged.next).toHaveBeenCalledOnce();
  });
});

describe('"← Volver" y aria-current en cada pantalla', () => {
  it('cada pantalla (salvo el inicio) tiene un Volver visible arriba, a la pantalla anterior lógica y como enlace común', async () => {
    await seed();
    for (const [name, { html, back }] of Object.entries(await screens())) {
      const nav = /<nav[\s\S]*?<\/nav>/.exec(html)![0];
      if (back === null) {
        expect(nav, name).not.toContain('adm-back');
        continue;
      }
      expect(nav, name).toContain(`<a href="${back}" class="adm-back">← Volver</a>`);
      expect(html.indexOf('adm-back'), name).toBeLessThan(html.indexOf('<h1'));
      expect(nav, name).toContain('<a href="/admin" class="adm-home">Inicio</a>'); // sin aria-current fuera del inicio
      expect(nav, name).not.toContain('aria-current');
    }
  });

  it('cada pantalla tiene un título (h1) que dice qué se hace ahí', async () => {
    await seed();
    const all = await screens();
    const h1 = (k: string) => /<h1[^>]*>([^<]*)</.exec(all[k]!.html)?.[1];
    expect(h1('textos')).toBe('Cambiar un texto');
    expect(h1('textos/portada')).toBe('Cambiar textos: Portada');
    expect(h1('textos/portada/hero-title')).toBe('Texto 2 de 5');
    expect(h1('publicar/1')).toBe('Esto cambiaste');
    expect(h1('publicar/2')).toBe('Mirá cómo queda');
    expect(h1('publicar/3')).toBe('Sí, publicar');
    expect(h1('eventos')).toBe('Talleres y ferias');
    expect(h1('eventos/nuevo')).toBe('Agregar un taller o feria');
    expect(h1('eventos/editar')).toBe('Cambiar un taller o feria');
    expect(h1('galeria')).toBe('Fotos y videos');
    expect(h1('galeria/nueva')).toBe('Subir una foto o video');
    expect(h1('galeria/editar foto')).toBe('Cambiar la foto');
    expect(h1('galeria/editar video')).toBe('Cambiar el video');
    expect(h1('ajustes')).toBe('Más opciones');
    for (const [name, { html }] of Object.entries(all)) expect(withoutPreview(html).match(/<h1/g), name).toHaveLength(1); // el h1 de la tarjeta está oculto (aria-hidden e inert)
  });

  it('"Ver cómo queda" tiene su propio Volver al inicio y ofrece "Sí, publicar" y "Así lo ven tus clientas"', async () => {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const html = await c.renderToString(PreviewBar as never, { props: { state: { dirty: true, lastPublish: null, lastChange: null } } });
    expect(html).toMatch(/<a href="\/admin" class="btn btn-ghost">← Volver<\/a>/);
    expect(html).toMatch(/<a href="\/admin\/publicar\/confirmar" class="btn btn-primary">Sí, publicar<\/a>/);
    expect(html).toContain('Así lo ven tus clientas.');
    expectClean('barra de ver cómo queda', html);
    const clean = await c.renderToString(PreviewBar as never, { props: { state: { dirty: false, lastPublish: null, lastChange: null } } });
    expect(clean).not.toContain('Sí, publicar');
    expectClean('barra sin cambios', clean);
  });
});

describe('confirmaciones sin JavaScript', () => {
  const details = (html: string) => [...html.matchAll(/<details class="adm-confirm">[\s\S]*?<\/details>/g)].map((m) => m[0]);

  it('"Sacar de la página" (talleres y ferias) pide confirmación con la frase clara y un botón "Sí" grande, apartado', async () => {
    await seed();
    const { html } = await render(EventsIndex, '/admin/eventos');
    const d = details(html);
    expect(d).toHaveLength(2); // dos talleres o ferias activos
    for (const x of d) {
      expect(x).toContain('Sacar de la página');
      expect(x).toContain('¿Seguro que querés sacar este taller o feria de la página? Se puede recuperar durante 30 días.');
      expect(x).toMatch(/<form method="post" action="\/api\/admin\/eventos\/t-\d\/borrar"[^>]*>\s*<button type="submit" class="btn btn-rosa"[^>]*>Sí, sacar de la página<\/button>/);
    }
    // el botón directo ya no existe: solo se llega al formulario de borrar a través del <details>
    expect(html.match(/\/api\/admin\/eventos\/t-\d\/borrar/g)).toHaveLength(2);
    expect(html).toContain('Recuperar');
    expect(html).toContain('<div class="adm-danger">');
  });

  it('"Sacar de la página" (fotos y videos) distingue foto de video y pide confirmación', async () => {
    await seed();
    const { html } = await render(MediaIndex, '/admin/galeria');
    const d = details(html);
    expect(d).toHaveLength(2);
    expect(d.join('')).toContain('¿Seguro que querés sacar esta foto de la página? Se puede recuperar durante 30 días.');
    expect(d.join('')).toContain('¿Seguro que querés sacar este video de la página? Se puede recuperar durante 30 días.');
    expect(html.match(/\/api\/admin\/media\/(foto|video)-1\/borrar/g)).toHaveLength(2);
  });

  it('los textos piden confirmación para "Dejar el texto de siempre" y "Descartar lo que cambié", apartados de "Guardar"', async () => {
    await seed();
    const { html } = await render(TextField, '/admin/textos/portada/hero-subtitle', { params: { seccion: 'portada', campo: 'hero-subtitle' } });
    const card = /<form[^>]*id="editar"[\s\S]*?<\/form>/.exec(html)![0];
    expect(card).toContain('Si seguís, tu texto se cambia por el de siempre');
    expect(card).toMatch(/<summary>Dejar el texto de siempre<\/summary>/);
    expect(card).toMatch(/name="accion" value="original" class="btn btn-rosa" formnovalidate>Sí, dejar el texto de siempre<\/button>/);
    expect(card).toMatch(/<summary>Descartar lo que cambié<\/summary>/);
    expect(card).toMatch(/name="accion" value="descartar" class="btn btn-rosa" formnovalidate>Sí, descartar lo que cambié<\/button>/);
    // "Guardar" va primero, en su propio bloque, y las acciones destructivas en otro bloque aparte
    const save = card.indexOf('>Guardar y pasar al siguiente</button>');
    const danger = card.indexOf('<div class="adm-danger">');
    expect(save).toBeGreaterThan(0);
    expect(danger).toBeGreaterThan(save);
    expect(card.slice(save, danger)).not.toContain('<button');
    expect(card.slice(0, danger)).not.toContain('value="original"');
    expect(card.slice(0, danger)).not.toContain('value="descartar"');
  });

  it('un texto sin tocar no ofrece nada para descartar', async () => {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const field = { key: 'hero.cta', section: 'portada', label: 'Botón', kind: 'line', max: 40 } as const;
    const html = await c.renderToString(TextFieldCard as never, { props: { main: { field, value: defaultText('hero.cta') }, hasNext: true } });
    expect(html).not.toContain('adm-confirm');
    expect(html).toContain('>Guardar este texto</button>');
  });

  it('en las listas: borrar, descartar y volver a la lista de siempre piden confirmación', async () => {
    await seed();
    const { html } = await render(TextSection, '/admin/textos/clientes', { params: { seccion: 'clientes' } });
    const d = details(html).join('');
    expect(d).toContain('Dejar la lista de siempre');
    expect(d).toContain('Descartar lo que cambié');
    expect(d).toContain('Sí, borrar');
    expect(d).toContain('¿Seguro que querés borrar este mensaje?');
    // ningún botón de borrar fuera de un <details>
    const outside = html.replace(/<details class="adm-confirm">[\s\S]*?<\/details>/g, '');
    expect(outside).not.toContain('value="borrar"');
    expect(outside).not.toContain('value="original"');
    expect(outside).not.toContain('value="descartar"');
  });

  it('los avisos de éxito no desaparecen solos (sin scripts) y ofrecen el siguiente paso con botones en vez del link "Panel"', async () => {
    await seed();
    const t1 = (await render(TextSection, '/admin/textos/portada?ok=guardado', { params: { seccion: 'portada' } })).html;
    const note = /<div class="adm-note"[\s\S]*?<\/div>\s*<\/div>/.exec(t1)![0];
    expect(note).toContain('role="status"');
    expect(note).toContain('Seguir con otro texto');
    expect(note).toContain('Ver cómo queda');
    expect(note).toContain('Terminé, quiero publicar');
    expect(note).toContain('href="/admin/publicar"');
    expect(note).not.toContain('>Panel<');
    const ev = (await render(EventsIndex, '/admin/eventos?ok=guardado')).html;
    expect(ev).toContain('Agregar otro');
    expect(ev).toContain('Terminé, quiero publicar');
    const photo = (await render(MediaIndex, '/admin/galeria?ok=guardado')).html;
    expect(photo).toContain('Subir otra foto o video');
    expect(readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8')).not.toMatch(/setTimeout\([^)]*(remove|hidden|display)/);
  });
});

describe('CSS del panel: lectura y toque', () => {
  const css = readFileSync(new URL('../src/layouts/AdminLayout.astro', import.meta.url), 'utf8');
  const bar = readFileSync(new URL('../src/components/PreviewBar.astro', import.meta.url), 'utf8');
  const rule = (sel: string, src = css) => new RegExp(`${sel.replace(/[.[\]()*]/g, '\\$&')} \\{([^}]*)\\}`).exec(src)?.[1] ?? '';

  it('texto base de 20 px, ayudas de 18 px, chips de 16 px y botones de 56 px', () => {
    expect(rule('.adm-main')).toContain('font-size: 1.25rem');
    expect(rule('.adm-hint')).toContain('font-size: 1.125rem');
    expect(rule('.adm-meta')).toContain('font-size: 1.125rem');
    expect(rule('.adm-main .chip')).toContain('font-size: 1rem');
    expect(rule('.adm-main .btn')).toContain('min-height: 56px');
    expect(rule('.adm-main .btn')).toContain('font-size: 1.25rem');
    expect(rule('.adm-task')).toContain('min-height: 56px');
    expect(rule('.adm-link')).toContain('min-height: 56px');
    expect(rule('.adm-confirm > summary')).toContain('min-height: 56px');
    expect(rule('.pv-actions .btn', bar)).toContain('min-height: 56px');
  });

  it('separación de 16 px o más entre botones y una sola columna en celular', () => {
    expect(rule('.adm-actions')).toMatch(/flex-direction: column; gap: 1rem/);
    expect(rule('.adm-nav')).toContain('gap: 1rem');
    expect(css).toMatch(/@media \(min-width: 40rem\) \{ \.adm-actions \{ flex-direction: row/); // en celular, una sola columna
    expect(rule('.adm-row')).not.toContain('grid-template-columns'); // los campos nunca se parten en dos columnas
    expect(css).not.toContain('grid-template-columns');
  });

  it('h1 y h2 del panel van en la letra sans (Nunito), nunca en la de adorno (Kaushan Script)', () => {
    expect(rule('.adm-main :is(h1, h2, h3):where(:not(.adm-live-body *))')).toContain('font-family: var(--font-sans)');
    expect(css).not.toContain('--font-display');
    expect(bar).not.toMatch(/\.pv-(msg|bar)[^}]*font-display/);
  });

  it('los colores de lo importante tienen contraste de 7:1 o más (botones, avisos, textos)', () => {
    const L = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    };
    const ratio = (a: string, b: string) => (Math.max(L(a), L(b)) + 0.05) / (Math.min(L(a), L(b)) + 0.05);
    const pairs: [string, string][] = [['#ffffff', '#7a3f0e'], ['#ffffff', '#8f2a3d'], ['#ffffff', '#14532d'], ['#7a1f30', '#f8dfe3'], ['#5c1522', '#fff5f6'], ['#6a2616', '#fbe3d9'], ['#7a1f30', '#fff5f6'], ['#33402b', '#f6f0dc'], ['#2f4a22', '#fffbef'], ['#2f4a22', '#dde6d3']];
    for (const [fg, bg] of pairs) expect(ratio(fg, bg), `${fg} sobre ${bg}`).toBeGreaterThanOrEqual(7);
    expect(rule('.adm-main .btn-primary')).toContain('#7a3f0e');
    expect(rule('.adm-main .btn-rosa')).toContain('#8f2a3d');
  });

  it('el foco visible de 3 px de todo el sitio se conserva y las acciones destructivas van apartadas, en otro color', () => {
    expect(readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8')).toMatch(/:focus-visible \{ [a-z]+: 3px solid/);
    expect(rule('.adm-danger')).toMatch(/border-top: 2px dashed/);
    expect(rule('.adm-danger')).toContain('margin-top: 2rem');
    expect(rule('.adm-confirm')).toContain('#8f2a3d');
  });

  it('no hay atributos style, <style> sueltos ni scripts inline en las pantallas', async () => {
    await seed();
    for (const [name, { html }] of Object.entries(await screens())) {
      expect(html, name).not.toMatch(/\sstyle=|<style/);
      // Solo /admin.js; la subida de fotos suma su script, que Astro empaqueta como archivo (type=module con src), nunca inline
      const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
      expect(scripts.filter((s) => !/\ssrc=/.test(s)), name).toEqual([]);
      expect(scripts, name).toContain('<script src="/admin.js" defer>');
      // Solo scripts del panel (archivos propios): el de la tarjeta en vivo es /admin-live.js
      for (const s of scripts) expect(s, name).toMatch(/^<script src="\/(admin|admin-live)\.js" defer>$|^<script type="module" src=/);
    }
  });
});
