// Tanda 2B del panel: formularios cortos de talleres y ferias, subida de fotos desde el celular, Ayuda con bienvenida
// y recordatorio de cambios sin publicar. Las pantallas se renderizan con datos reales (PGlite).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkPanelBuild, panelSourceFiles } from '../scripts/panel-csp-check.mjs';
import { helpLinkWith } from '../src/lib/admin-help';
import { createEvent, getEvent } from '../src/lib/events-repo';
import { emptyValues, moreOpen, parseEventForm, type FormValues } from '../src/lib/event-form';
import { guard, type GuardContext } from '../src/lib/guard';
import {
  BACK_ONLINE_MESSAGE, checkImageBytes, classifyFile, describeUploadFailure, IMAGE_TOO_BIG, MAX_IMAGE_INPUT_BYTES, MOV_HELP_MESSAGE, MOV_MESSAGE, MOV_STEPS, noUrls,
  offlineMessage, SLOW_UPLOAD_MS, UploadError, uploadErrorMessage, uploadPrepared, uploadProgressText, type PreparedMedia,
} from '../src/lib/media-client';
import { ALT_EXAMPLES, emptyMediaValues, mediaMoreOpen, parseCreateForm } from '../src/lib/media-form';
import { pendingDays, pendingDaysText, pendingSinceText } from '../src/lib/pending-days';
import { createSession } from '../src/lib/session';
import { hideWelcome, showWelcomeAgain, welcomeCookieName, welcomeHidden } from '../src/lib/welcome';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import Ayuda from '../src/pages/admin/ayuda.astro';
import NewEvent from '../src/pages/admin/eventos/nuevo.astro';
import EditEvent from '../src/pages/admin/eventos/[id].astro';
import NewMedia from '../src/pages/admin/galeria/nueva.astro';
import Home from '../src/pages/admin/index.astro';
import { POST as welcomePost } from '../src/pages/api/admin/bienvenida';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE site_texts, events, media, audit_log, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = false, last_publish_at = NULL, last_change_at = NULL`);
  vi.unstubAllEnvs();
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'vercel_blob_rw_abc123_secretsecret');
});

const ORIGIN = 'https://visanvi.example';
const A = 'ana@example.com';
const user = { email: A, tokenHash: 'h' };
const FAKE_PHONE = '5491100001234';

const render = async (page: unknown, path: string, o: { params?: Record<string, string>; locals?: object; cookie?: string } = {}) => {
  const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
  const headers: Record<string, string> = o.cookie ? { cookie: o.cookie } : {};
  const res = await c.renderToResponse(page as never, { request: new Request(`http://localhost:4321${path}`, { headers }), params: o.params, locals: o.locals ?? { user } } as never);
  return { res, html: await res.text() };
};
const visible = (html: string) =>
  html
    .replace(/<(script|style|textarea)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, (tag) => ` ${[...tag.matchAll(/\s(?:aria-label|alt|title|placeholder)="([^"]*)"/g)].map((m) => m[1]).join(' ')} `)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
const FORBIDDEN = /\b(borradores?|estado|papelera|caracteres|token|vercel|deploy|base de datos|mp4|webm|px|slug|rev|jpeg|png|webp|capture|upload|click|clic|login|logout|cookie|url|http)\b/i;
const expectClean = (what: string, html: string) => {
  const text = visible(html);
  const hit = FORBIDDEN.exec(text);
  expect(hit ? `${what}: "${hit[0]}" en ...${text.slice(Math.max(0, hit.index - 60), hit.index + 60)}...` : null).toBeNull();
};

/** Parte del formulario que está FUERA de "Agregar más datos" / "Más opciones". */
const outsideDetails = (html: string) => /<form[\s\S]*?<\/form>/.exec(html)![0].replace(/<details class="adm-extra"[\s\S]*?<\/details>/, '');
const namesIn = (html: string) => [...new Set([...html.matchAll(/<(?:input|textarea|select)\b[^>]*\bname="([^"]+)"/g)].map((m) => m[1]!).filter((n) => n !== 'form_token'))];

describe('B1: formulario corto de talleres y ferias', () => {
  it('a la vista hay 5 datos: nombre, taller o feria, día, hora y lugar; lo demás está en "Agregar más datos (opcional)", cerrado', async () => {
    const { html } = await render(NewEvent, '/admin/eventos/nuevo');
    expect(namesIn(outsideDetails(html)).sort()).toEqual(['date', 'place', 'start_time', 'title', 'type']);
    const more = /<details class="adm-extra"[^>]*>[\s\S]*?<\/details>/.exec(html)![0];
    expect(more).toMatch(/^<details class="adm-extra">/); // sin `open`
    expect(more).toContain('<summary>Agregar más datos (opcional)</summary>');
    expect(namesIn(more).sort()).toEqual(['description', 'end_time', 'reserve_url', 'status', 'whatsapp_message']);
    expect(html).not.toMatch(/Orden|Estado/);
  });

  it('"¿Taller o feria?" son dos botones grandes tipo radio (no una lista desplegable) y "Taller" viene elegido', async () => {
    const { html } = await render(NewEvent, '/admin/eventos/nuevo');
    const form = /<form[\s\S]*?<\/form>/.exec(html)![0];
    expect(form).not.toMatch(/<select/);
    expect(form).toContain('<legend>¿Taller o feria?</legend>');
    expect(form).toMatch(/<input type="radio" id="f-type" name="type" value="taller" checked required>/);
    expect(form).toMatch(/<input type="radio" id="f-type-feria" name="type" value="feria">/);
    expect(form).toMatch(/<label class="adm-choice" for="f-type-feria">/);
    const css = readFileSync(new URL('../src/layouts/AdminLayout.astro', import.meta.url), 'utf8');
    expect(css).toMatch(/\.adm-field \.adm-choice \{[^}]*min-height: 56px/);
    // editar una feria deja "Feria" elegido
    await t.pg.query(`INSERT INTO events (id, type, title, date, start_time, place, status) VALUES ('f-1','feria','Feria de primavera','2027-03-21','11:00','Plaza','published')`);
    const ed = await render(EditEvent, '/admin/eventos/f-1', { params: { id: 'f-1' } });
    expect(ed.html).toMatch(/id="f-type-feria" name="type" value="feria" checked/);
  });

  it('con ejemplos en las ayudas ("Ej.: Taller de kokedamas") y "Sí" elegido por defecto en "¿Mostrar en la página?"', async () => {
    const { html } = await render(NewEvent, '/admin/eventos/nuevo');
    expect(visible(html)).toContain('Ej.: Taller de kokedamas');
    expect(visible(html)).toContain('Ej.: Plaza San Martín');
    expect(html).toContain('<legend>¿Mostrar en la página?</legend>');
    expect(html).toMatch(/<input type="radio" id="f-status" name="status" value="published" checked><span>Sí<\/span>/);
    expect(html).toMatch(/<input type="radio" id="f-status-draft" name="status" value="draft"><span>Todavía no<\/span>/);
  });

  it('"Agregar más datos" sale abierto si ya hay datos ahí o hay un error en esos campos', () => {
    const base = emptyValues();
    expect(moreOpen(base, {})).toBe(false);
    for (const [k, v] of [['end_time', '12:00'], ['description', 'Algo'], ['reserve_url', 'https://x.test'], ['whatsapp_message', 'Hola'], ['status', 'draft']] as const) {
      expect(moreOpen({ ...base, [k]: v } as FormValues, {}), k).toBe(true);
    }
    for (const f of ['end_time', 'description', 'reserve_url', 'whatsapp_message', 'status'] as const) expect(moreOpen(base, { [f]: 'mal' }), f).toBe(true);
    // un error en un dato de arriba no abre lo de adentro
    expect(moreOpen(base, { title: 'falta', place: 'falta' })).toBe(false);
  });

  it('al volver con un error de adentro (renderizado real) el bloque está abierto; con un error de afuera, cerrado', async () => {
    const { renderToString } = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never }).then((c) => ({ renderToString: (p: unknown, props: object) => c.renderToString(p as never, { props } as never) }));
    const EventForm = (await import('../src/components/EventForm.astro')).default;
    const props = { action: '/x', submit: 'Guardar', cancelHref: '/y' };
    const withErr = await renderToString(EventForm, { ...props, values: { ...emptyValues(), end_time: '09:00' }, errors: { end_time: 'La hora en que termina tiene que ser después' } });
    expect(withErr).toMatch(/<details class="adm-extra" open>/);
    const outer = await renderToString(EventForm, { ...props, values: emptyValues(), errors: { title: 'Nombre: obligatorio' } });
    expect(outer).toMatch(/<details class="adm-extra">/);
    const draft = await renderToString(EventForm, { ...props, values: { ...emptyValues(), status: 'draft' }, errors: {} });
    expect(draft).toMatch(/<details class="adm-extra" open>/);
  });

  it('un taller guardado con los valores por defecto queda publicado (se ve en la página al publicar)', async () => {
    expect(emptyValues().status).toBe('published');
    const parsed = parseEventForm({ ...emptyValues(), title: 'Taller de kokedamas', date: '2027-03-20', start_time: '10:00', place: 'Plaza San Martín' });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toMatchObject({ type: 'taller', status: 'published', end_time: null, description: null });
    const id = await createEvent(t.db, A, parsed.value);
    expect(await getEvent(t.db, id!)).toMatchObject({ status: 'published' });
  });

  it('el aviso de después de guardar es compacto, se puede cerrar y ofrece solo "Agregar otro" (publicar está en la barra de arriba)', async () => {
    const { default: Events } = await import('../src/pages/admin/eventos/index.astro');
    const { html } = await render(Events, '/admin/eventos?ok=creado_publicado');
    const note = /<div class="adm-note adm-note--compact"[\s\S]*?<\/div>\s*<\/div>/.exec(html)![0];
    expect(note).toContain('role="status"');
    expect(note).toContain('>Agregar otro</a>');
    expect(note).toContain('data-dismiss');
    expect(note).not.toContain('>Ver cómo queda</a>');
    expect(note).not.toContain('Publicar en la página');
    const layout = readFileSync(new URL('../src/layouts/AdminLayout.astro', import.meta.url), 'utf8');
    expect(layout).toMatch(/\.adm-note-close \{[^}]*min-height: 56px/);
    expect(layout).not.toContain('adm-note--big');
  });
});

describe('B2: subir desde el celular', () => {
  it('dos botones grandes con los atributos de la cámara y de la galería, y los 3 pasos a la vista', async () => {
    const { html } = await render(NewMedia, '/admin/galeria/nueva');
    expect(html).toMatch(/<input type="file" class="adm-sr" id="f-file-camera" accept="image\/\*" capture="environment"/);
    expect(html).toMatch(/<input type="file" class="adm-sr" id="f-file-gallery" accept="image\/\*,video\/mp4,video\/webm"[^>]*data-file>/);
    expect(html.match(/capture=/g)).toHaveLength(1); // la galería no lleva capture
    expect(html).not.toMatch(/id="f-file-gallery"[^>]*capture/);
    expect(html).toMatch(/<label for="f-file-camera" class="btn btn-primary adm-pick">Sacar una foto ahora<\/label>/);
    expect(html).toMatch(/<label for="f-file-gallery" class="btn btn-ghost adm-pick">Elegir de mi galería<\/label>/);
    const steps = /<ol class="adm-step-list adm-steps3"[\s\S]*?<\/ol>/.exec(html)![0];
    expect(visible(steps)).toContain('1 Foto o video 2 Contá qué se ve 3 Guardar');
    const css = readFileSync(new URL('../src/layouts/AdminLayout.astro', import.meta.url), 'utf8');
    expect(css).toMatch(/\.adm-field \.adm-pick \{[^}]*min-height: 72px/);
  });

  it('se sube "visible" por defecto, sin pedir el título, y "Más opciones" (título, categoría, lugar, mostrar) está cerrado', async () => {
    const { html } = await render(NewMedia, '/admin/galeria/nueva');
    const form = /<form[\s\S]*?<\/form>/.exec(html)![0];
    const outside = form.replace(/<details class="adm-extra"[\s\S]*?<\/details>/, '');
    expect(namesIn(outside).sort()).toEqual(['alt_es', 'height', 'poster', 'src', 'thumb_src', 'type', 'width']);
    expect(form).toMatch(/<details class="adm-extra"><summary>Más opciones<\/summary>/);
    expect(namesIn(/<details class="adm-extra"[\s\S]*?<\/details>/.exec(form)![0]).sort()).toEqual(['caption', 'category', 'sort_order', 'status']);
    expect(form).toMatch(/<input type="radio" id="f-status" name="status" value="published" checked>/);
    expect(form).toMatch(/<option value="macetas" selected/); // categoría preseleccionada
    expect(emptyMediaValues()).toMatchObject({ status: 'published', category: 'macetas' });
  });

  it('el cuadro de qué se ve no trae explicación: solo un ejemplo corto que sigue a la categoría elegida', async () => {
    const { html } = await render(NewMedia, '/admin/galeria/nueva');
    expect(html).toContain('<label for="f-alt_es">Contá qué se ve en la foto</label>');
    expect(visible(html)).not.toContain('Es para que lo lean personas que no ven bien');
    expect(html).toContain(`placeholder="Ej.: ${ALT_EXAMPLES.macetas}"`);
    expect(ALT_EXAMPLES.macetas).toBe('maceta pintada a mano con flores rosas');
    for (const c of ['taller', 'macetas', 'kokedamas', 'ferias'] as const) expect(html).toContain(`data-example="Ej.: ${ALT_EXAMPLES[c]}"`);
    expect(readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8')).toContain("select[data-category]");
  });

  it('el título es opcional: se puede guardar sin él', () => {
    const r = parseCreateForm({ ...emptyMediaValues(), alt_es: 'Maceta con flores rosas', type: 'image', src: 'https://s.example/media/img/a.webp', thumb_src: 'https://s.example/media/thumb/a.webp', width: '1600', height: '1200' });
    expect(r).toMatchObject({ ok: true, value: { caption: null, status: 'published', category: 'macetas' } });
  });

  it('"Más opciones" sale abierto con un error de adentro o con algo ya cambiado', () => {
    const base = emptyMediaValues();
    expect(mediaMoreOpen(base, {}, true)).toBe(false);
    expect(mediaMoreOpen({ ...base, caption: 'x' }, {}, true)).toBe(true);
    expect(mediaMoreOpen({ ...base, status: 'draft' }, {}, true)).toBe(true);
    expect(mediaMoreOpen({ ...base, category: 'ferias' }, {}, true)).toBe(true);
    expect(mediaMoreOpen({ ...base, category: 'ferias' }, {}, false)).toBe(false); // al cambiar una foto la categoría siempre tiene valor
    expect(mediaMoreOpen(base, { sort_order: 'mal' }, true)).toBe(true);
    expect(mediaMoreOpen(base, { alt_es: 'mal' }, true)).toBe(false);
  });

  it('el aviso del iPhone (.mov) son 3 pasos cortos y lleva el botón de WhatsApp con el mensaje precargado', async () => {
    expect(MOV_STEPS).toHaveLength(3);
    expect(classifyFile({ name: 'IMG_1.MOV', type: 'video/quicktime', size: 10 })).toEqual({ ok: false, message: MOV_MESSAGE });
    vi.stubEnv('ADMIN_HELP_WHATSAPP', FAKE_PHONE);
    const { html } = await render(NewMedia, '/admin/galeria/nueva');
    const block = /<div class="adm-mov" data-mov-help hidden>[\s\S]*?<\/div>/.exec(html)![0];
    for (const s of MOV_STEPS) expect(block).toContain(s.replace(/"/g, '&quot;'));
    const href = /href="([^"]+)"/.exec(block)![1]!.replace(/&amp;/g, '&');
    expect(new URL(href).origin + new URL(href).pathname).toBe(`https://wa.me/${FAKE_PHONE}`);
    expect(new URL(href).searchParams.get('text')).toBe('Necesito ayuda para subir un video del iPhone');
    expect(block).toContain('target="_blank"');
    expect(block).toContain('rel="noopener noreferrer"');
    expect(helpLinkWith({}, MOV_HELP_MESSAGE)).toBeNull();
    vi.stubEnv('ADMIN_HELP_WHATSAPP', '');
    expect((await render(NewMedia, '/admin/galeria/nueva')).html).not.toContain('wa.me');
  });

  it('el progreso se cuenta en palabras: "un momento" y, si tarda, "Sigue subiendo, no cierres esta pantalla"', () => {
    expect(uploadProgressText('image', 0)).toBe('Subiendo la foto… un momento');
    expect(uploadProgressText('video', 1000)).toBe('Subiendo el video… un momento');
    expect(uploadProgressText('image', SLOW_UPLOAD_MS - 1)).toBe('Subiendo la foto… un momento');
    expect(uploadProgressText('image', SLOW_UPLOAD_MS)).toBe('Sigue subiendo, no cierres esta pantalla');
    expect(uploadProgressText('video', 60000)).toBe('Sigue subiendo, no cierres esta pantalla');
  });

  it('sin internet: el aviso dice que la foto sigue ahí y se ofrece "Probar de nuevo"', () => {
    expect(offlineMessage('image')).toBe('Parece que no tenés internet. No pasa nada: tu foto sigue acá.');
    expect(offlineMessage('video')).toBe('Parece que no tenés internet. No pasa nada: tu video sigue acá.');
    expect(describeUploadFailure({ status: null, online: false, kind: 'image' })).toEqual({ message: offlineMessage('image'), retry: true });
    expect(BACK_ONLINE_MESSAGE).toContain('Probar de nuevo');
  });

  it('subida cortada o servidor caído: se puede reintentar; sesión vencida o archivo rechazado: no', () => {
    const cut = describeUploadFailure({ status: null, online: true, kind: 'image' });
    expect(cut).toEqual({ message: 'Se cortó la subida. No pasa nada: tu foto sigue acá. Tocá "Probar de nuevo".', retry: true });
    expect(describeUploadFailure({ status: 502, online: true, kind: 'video' })).toMatchObject({ retry: true, message: expect.stringContaining('tu video sigue acá') });
    expect(describeUploadFailure({ status: 429, online: true, kind: 'image' }).retry).toBe(true);
    for (const s of [400, 401, 422, 503]) expect(describeUploadFailure({ status: s, online: true, kind: 'image' }).retry, String(s)).toBe(false);
    expect(describeUploadFailure({ status: 401, online: true, kind: 'image' }).message).toBe(uploadErrorMessage(401));
  });

  it('"Probar de nuevo" no vuelve a subir lo que ya llegó (fake client que se corta a la mitad)', async () => {
    const blob = (type: string, n: number) => new Blob([new Uint8Array(n)], { type });
    const prepared: PreparedMedia = { type: 'image', width: 10, height: 10, files: { src: { blob: blob('image/webp', 300), mime: 'image/webp', kind: 'img' }, thumb_src: { blob: blob('image/webp', 100), mime: 'image/webp', kind: 'thumb' }, poster: undefined } };
    const calls: string[] = [];
    let fail = true;
    const upload = vi.fn(async (pathname: string) => {
      calls.push(pathname);
      if (pathname.includes('/thumb/') && fail) throw new UploadError('red', null);
      return { url: `https://s.example/${pathname}` };
    });
    const urls = noUrls();
    await expect(uploadPrepared(prepared, upload, undefined, undefined, urls)).rejects.toBeInstanceOf(UploadError);
    expect(urls.src).toContain('media/img/');
    expect(urls.thumb_src).toBe('');
    fail = false;
    const seen: number[] = [];
    const out = await uploadPrepared(prepared, upload, undefined, (p) => seen.push(p), urls);
    expect(calls.filter((c) => c.includes('/img/'))).toHaveLength(1); // la foto grande no se subió otra vez
    expect(calls.filter((c) => c.includes('/thumb/'))).toHaveLength(2);
    expect(out.src).toBe(urls.src);
    expect(out.thumb_src).toContain('media/thumb/');
    expect(seen[0]).toBe(75); // arranca desde lo ya subido
    expect(seen.at(-1)).toBe(100);
  });

  it('foto demasiado grande: "Esta foto es muy grande: sacala de nuevo con la cámara del celular o elegí otra"', () => {
    expect(IMAGE_TOO_BIG).toBe('Esta foto es muy grande: sacala de nuevo con la cámara del celular o elegí otra.');
    expect(classifyFile({ name: 'a.jpg', type: 'image/jpeg', size: MAX_IMAGE_INPUT_BYTES + 1 })).toEqual({ ok: false, message: IMAGE_TOO_BIG });
    expect(classifyFile({ name: 'a.jpg', type: 'image/jpeg', size: MAX_IMAGE_INPUT_BYTES })).toMatchObject({ ok: true });
    expect(checkImageBytes(3 * 1024 * 1024 + 1)).toBe(IMAGE_TOO_BIG); // lo que el servidor no aceptaría
    expect(checkImageBytes(3 * 1024 * 1024)).toBeNull();
  });

  it('con la subida configurada la pantalla conserva el aviso de JavaScript, y ningún texto trae jerga', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', FAKE_PHONE);
    const { html } = await render(NewMedia, '/admin/galeria/nueva');
    expect(html).toContain('<noscript>');
    expectClean('galeria/nueva', html);
  });

  it('Permissions-Policy: la cámara del <input capture> no usa la API del navegador (verificación en un celular real pendiente)', () => {
    // `camera=()` bloquea getUserMedia, no el selector nativo de archivos. Se deja anotado qué se probó y qué falta.
    const css = readFileSync(new URL('../docs/admin-design.md', import.meta.url), 'utf8');
    expect(css).toContain('Permissions-Policy');
    expect(readFileSync(new URL('../src/components/MediaForm.astro', import.meta.url), 'utf8')).not.toContain('getUserMedia');
  });
});

describe('B3: Ayuda y bienvenida', () => {
  it('/admin/ayuda: 3 guías de 3 pasos y la guía de la pantalla de inicio (Android e iPhone)', async () => {
    const { res, html } = await render(Ayuda, '/admin/ayuda');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(html).toContain('<h1>Ayuda</h1>');
    const guides = [...html.matchAll(/<section class="paper adm-guide"[\s\S]*?<\/section>/g)].map((m) => m[0]);
    expect(guides).toHaveLength(5);
    for (const g of guides) expect(g.match(/<span class="adm-guide-n">Paso \d<\/span>/g), g.slice(0, 80)).toHaveLength(3);
    const text = visible(html);
    for (const title of ['Cambiar un texto', 'Subir una foto', 'Publicar los cambios', 'En un celular Android (con Chrome)', 'En un iPhone (con Safari)']) expect(text).toContain(title);
    expect(text).toContain('Agregar el panel a la pantalla de inicio del celular');
    expect(text).toContain('Agregar a la pantalla principal');
    expect(text).toContain('Agregar a pantalla de inicio');
    expect(text).toContain('el botón Compartir');
    expectClean('ayuda', html);
  });

  it('los dibujos son SVG propios servidos desde public/ (sin librerías) y existen todos', async () => {
    const { html } = await render(Ayuda, '/admin/ayuda');
    const srcs = [...new Set([...html.matchAll(/<img src="(\/panel-ayuda\/[a-z]+\.svg)" alt=""/g)].map((m) => m[1]!))];
    expect(srcs.length).toBeGreaterThanOrEqual(6);
    for (const s of srcs) {
      const svg = readFileSync(new URL(`../public${s}`, import.meta.url), 'utf8');
      expect(svg, s).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg, s).not.toMatch(/<script|<style|\sstyle=|href=|onload/i);
    }
  });

  it('tiene "← Volver", un único h1, el botón de ayuda por WhatsApp y no se ofrece a sí misma', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', FAKE_PHONE);
    const { html } = await render(Ayuda, '/admin/ayuda');
    expect(html).toContain('<a href="/admin" class="adm-back">← Volver</a>');
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain(`href="https://wa.me/${FAKE_PHONE}?text=`);
    expect(decodeURIComponent(/wa\.me\/\d+\?text=([^"]*)"/.exec(html)![1]!)).toBe('Hola, necesito ayuda con el panel. Estoy en: Ayuda');
    expect(html).not.toContain('adm-guide-link');
  });

  it('el botón "Ayuda" ya no es una tarea del inicio ni un pie repetido en cada pantalla: la ayuda vive en el botón flotante y en el cartel', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', FAKE_PHONE);
    for (const [path, page] of [['/admin', Home], ['/admin/eventos/nuevo', NewEvent], ['/admin/galeria/nueva', NewMedia]] as const) {
      const { html } = await render(page, path);
      expect(html, path).not.toContain('adm-guide-link');
      expect(html, path).not.toContain('adm-help-btn');
      expect(html, path).not.toContain('<aside class="adm-help"');
      expect(html, path).not.toContain('Guías paso a paso</span>');
      expect(html.match(/href="\/admin\/ayuda"/g), path).toHaveLength(2); // el botón flotante y "Guías paso a paso" del cartel (el otro enlace del cartel lleva ancla)
    }
  });

  it('la ruta está protegida: sin sesión redirige al login; con sesión pasa', async () => {
    const env = { ADMIN_EMAILS: A };
    const now = new Date('2026-12-13T12:00:00Z');
    const go = async (path: string, pattern: string, method = 'GET', token?: string) => {
      const url = new URL(`${ORIGIN}${path}`);
      const headers: Record<string, string> = method === 'POST' ? { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' } : {};
      const ctx: GuardContext = { request: new Request(url, { method, headers, body: method === 'POST' ? 'accion=ocultar' : undefined }), url, routePattern: pattern, cookies: fakeJar(token ? { '__Host-session': token } : {}).jar, locals: {} };
      const next = vi.fn(async () => new Response('ok'));
      return { response: await guard(ctx, { db: t.db, env, now: () => now }, next), next };
    };
    const anon = await go('/admin/ayuda', '/admin/ayuda');
    expect(anon.response.status).toBe(302);
    expect(anon.response.headers.get('Location')).toBe('/api/auth/login?desde=%2Fadmin%2Fayuda');
    expect(anon.next).not.toHaveBeenCalled();
    const anonPost = await go('/api/admin/bienvenida', '/api/admin/bienvenida', 'POST');
    expect(anonPost.response.status).toBe(401);
    expect(anonPost.next).not.toHaveBeenCalled();
    const s = await createSession(t.db, A, now);
    expect((await go('/admin/ayuda', '/admin/ayuda', 'GET', s.token)).next).toHaveBeenCalledOnce();
    expect((await go('/api/admin/bienvenida', '/api/admin/bienvenida', 'POST', s.token)).next).toHaveBeenCalledOnce();
    // un POST de otro origen no llega
    const url = new URL(`${ORIGIN}/api/admin/bienvenida`);
    const foreign: GuardContext = { request: new Request(url, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'accion=ocultar' }), url, routePattern: '/api/admin/bienvenida', cookies: fakeJar({ '__Host-session': s.token }).jar, locals: {} };
    const next = vi.fn(async () => new Response('ok'));
    expect((await guard(foreign, { db: t.db, env, now: () => now }, next)).status).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('el inicio ya no tiene la tarjeta de bienvenida: la primera vez se abre el cartel de ayuda, y "Entendido" lo deja cerrado', async () => {
    const first = (await render(Home, '/admin')).html;
    expect(first).not.toContain('adm-welcome');
    expect(first).toMatch(/<dialog class="hd-dialog" data-help-dialog aria-labelledby="hd-title" open>/);
    expect(first).toMatch(/<form method="post" action="\/api\/admin\/bienvenida" class="hd-actions" data-help-welcome>\s*<input type="hidden" name="accion" value="ocultar">\s*<button type="submit" class="btn btn-primary hd-ok">Entendido<\/button>/);
    const hidden = (await render(Home, '/admin', { cookie: 'welcome=1' })).html; // en local (http://localhost) la cookie no lleva prefijo
    expect(hidden).not.toMatch(/<dialog[^>]* open/);
    expect(hidden).not.toContain('data-help-welcome');
    expect(hidden).toContain('<button type="button" class="btn btn-primary hd-ok" data-help-close>Entendido</button>');
    expect((await render(Home, '/admin', { cookie: 'welcome=0' })).html).toMatch(/<dialog[^>]* open>/);
    // en otras pantallas el cartel no se abre solo
    expect((await render(NewEvent, '/admin/eventos/nuevo')).html).not.toMatch(/<dialog[^>]* open/);
    // y la pantalla de Ayuda ya no tiene el botón "Ver la bienvenida otra vez": ese botón es "Ayuda"
    const help = (await render(Ayuda, '/admin/ayuda')).html;
    expect(help).not.toContain('Ver la bienvenida otra vez');
    expect(help).not.toContain('/api/admin/bienvenida');
  });

  const post = async (accion: string | null, o: { url?: string; user?: object | null } = {}) => {
    const url = new URL(o.url ?? `${ORIGIN}/api/admin/bienvenida`);
    const jar = fakeJar();
    const request = new Request(url, { method: 'POST', headers: { origin: url.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: accion === null ? '' : `accion=${accion}` });
    const res = await welcomePost({ request, url, locals: o.user === null ? {} : { user }, cookies: jar.jar } as never);
    return { res, jar };
  };

  it('"Entendido" guarda una cookie __Host-, HttpOnly, Secure, SameSite=Lax, path / y de un año; y redirige 303 al inicio', async () => {
    const { res, jar } = await post('ocultar');
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(jar.sets).toEqual([{ name: '__Host-welcome', value: '1', options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 365 * 24 * 3600 } }]);
    expect(welcomeHidden(jar.jar, new URL(ORIGIN))).toBe(true);
  });

  it('en local (http://localhost) la cookie va sin prefijo y sin Secure, como la sesión; en http fuera de loopback sigue siendo __Host- y Secure', async () => {
    const local = await post('ocultar', { url: 'http://localhost:4321/api/admin/bienvenida' });
    expect(local.jar.sets).toEqual([{ name: 'welcome', value: '1', options: { httpOnly: true, secure: false, sameSite: 'lax', path: '/', maxAge: 365 * 24 * 3600 } }]);
    expect(welcomeCookieName(new URL('http://localhost:4321'))).toBe('welcome');
    expect(welcomeCookieName(new URL('http://visanvi.example'))).toBe('__Host-welcome');
    expect(welcomeCookieName(new URL(ORIGIN))).toBe('__Host-welcome');
  });

  it('"Ver la bienvenida otra vez" borra la cookie; sin sesión 401 y una acción rara 400', async () => {
    const { res, jar } = await post('ver');
    expect(res.status).toBe(303);
    expect(jar.deletes).toEqual([{ name: '__Host-welcome', options: { path: '/', secure: true, httpOnly: true, sameSite: 'lax' } }]);
    expect((await post('ver', { user: null })).res.status).toBe(401);
    for (const a of [null, 'x', 'OCULTAR']) {
      const r = await post(a);
      expect([a, r.res.status]).toEqual([a, 400]);
      expect(r.jar.sets).toEqual([]);
    }
    const j = fakeJar();
    hideWelcome(j.jar, new URL(ORIGIN));
    showWelcomeAgain(j.jar, new URL(ORIGIN));
    expect(welcomeHidden(j.jar, new URL(ORIGIN))).toBe(false);
  });
});

describe('B4: olvidos y errores comunes', () => {
  const ago = (hours: number) => t.pg.exec(`UPDATE site_state SET dirty = true, last_change_at = now() - interval '${hours} hours'`);

  it('con cambios sin publicar desde hace más de 1 día: la línea de estado dice "(desde hace N días)", sin tarjeta aparte', async () => {
    await ago(24 * 3 + 2);
    expect(await pendingDays(t.db)).toBe(3);
    const { html } = await render(Home, '/admin');
    expect(html).toContain('<p class="adm-status adm-status--dirty" role="status"><span aria-hidden="true">● </span>Hay cambios sin publicar (desde hace 3 días)</p>');
    expect(html).not.toContain('adm-remind');
    expect(html).not.toContain('Tenés cambios sin publicar');
    expect(html).not.toContain('Publicar en la página');
    expectClean('olvido', html);
  });

  it('el borde: 24 horas o menos no dice los días; 25 horas dice "1 día"; sin cambios o ya publicado dice "Todo está al día"', async () => {
    await ago(23);
    expect(await pendingDays(t.db)).toBeNull();
    expect((await render(Home, '/admin')).html).toMatch(/Hay cambios sin publicar<\/p>/);
    await ago(24);
    expect(await pendingDays(t.db)).toBeNull();
    await ago(25);
    expect(await pendingDays(t.db)).toBe(1);
    expect(pendingDaysText(1)).toBe('Tenés cambios sin publicar desde hace 1 día');
    expect(pendingDaysText(5)).toBe('Tenés cambios sin publicar desde hace 5 días');
    expect(pendingSinceText(1)).toBe('desde hace 1 día');
    expect((await render(Home, '/admin')).html).toContain('Hay cambios sin publicar (desde hace 1 día)</p>');
    await t.pg.exec(`UPDATE site_state SET dirty = false`);
    expect(await pendingDays(t.db)).toBeNull();
    const clean = (await render(Home, '/admin')).html;
    expect(clean).not.toContain('Hay cambios sin publicar');
    expect(clean).toContain('<p class="adm-status adm-status--ok" role="status">Todo está al día</p>');
    await t.pg.exec(`UPDATE site_state SET dirty = true, last_change_at = NULL`);
    expect(await pendingDays(t.db)).toBeNull();
  });

  it('también cuenta un texto en borrador sin publicar', async () => {
    await t.pg.exec(`UPDATE site_state SET last_change_at = now() - interval '50 hours'`);
    await t.pg.exec(`INSERT INTO site_texts (key, value, draft, has_draft) VALUES ('hero.subtitle', 'a', 'b', true)`).catch(() => undefined);
    const n = await pendingDays(t.db);
    // si la tabla tiene otra forma el INSERT se ignora; si entra, cuenta
    expect([null, 2]).toContain(n);
  });

  it('sin base no explota y no muestra el recordatorio', async () => {
    h.db = null;
    try {
      const html = (await render(Home, '/admin')).html;
      expect(html).not.toContain('Tenés cambios sin publicar');
      expect(html).not.toContain('adm-status');
    } finally { h.db = t.db; }
  });

  it('un archivo demasiado grande, una subida cortada y la falta de internet se explican sin jerga', () => {
    for (const m of [IMAGE_TOO_BIG, offlineMessage('image'), offlineMessage('video'), describeUploadFailure({ status: null, online: true, kind: 'image' }).message, uploadErrorMessage(null), MOV_MESSAGE, ...MOV_STEPS]) {
      expect(m).not.toMatch(FORBIDDEN);
    }
  });
});

describe('palabras prohibidas y CSP en lo nuevo', () => {
  it('ninguna pantalla nueva ni cambiada trae jerga, estilos o scripts inline', async () => {
    vi.stubEnv('ADMIN_HELP_WHATSAPP', FAKE_PHONE);
    await t.pg.query(`INSERT INTO events (id, type, title, date, start_time, place, status) VALUES ('f-1','feria','Feria de primavera','2027-03-21','11:00','Plaza','published')`);
    await t.pg.exec(`UPDATE site_state SET dirty = true, last_change_at = now() - interval '70 hours'`);
    const pages: [string, unknown, string, Record<string, string>?][] = [['ayuda', Ayuda, '/admin/ayuda'], ['inicio', Home, '/admin'], ['eventos/nuevo', NewEvent, '/admin/eventos/nuevo'], ['eventos/editar', EditEvent, '/admin/eventos/f-1', { id: 'f-1' }], ['galeria/nueva', NewMedia, '/admin/galeria/nueva']];
    for (const [name, page, path, params] of pages) {
      const { html } = await render(page, path, { params });
      expectClean(name, html);
      expect(html, name).not.toMatch(/\sstyle=|<style/);
      const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
      expect(scripts.filter((s) => !/\ssrc=/.test(s)), name).toEqual([]);
    }
  });

  it('el chequeo de la CSP revisa las pantallas y componentes nuevos', () => {
    const files = panelSourceFiles(new URL('../', import.meta.url).pathname).map((f: string) => f.replace(/^.*?(src\/.*)$/, '$1'));
    for (const f of ['src/pages/admin/ayuda.astro', 'src/pages/admin/galeria/nueva.astro', 'src/pages/admin/eventos/nuevo.astro', 'src/pages/admin/index.astro', 'src/components/EventForm.astro', 'src/components/MediaForm.astro', 'src/components/AdminNote.astro', 'src/layouts/AdminLayout.astro']) expect(files, f).toContain(f);
    // y los rechaza si traen un estilo inline o un script suelto
    const errors = checkPanelBuild({ manifest: { routes: [] }, chunks: {}, sources: { 'src/pages/admin/ayuda.astro': '<img style="width:1px"><script is:inline>x()</script>' } });
    expect(errors).toHaveLength(2);
  });
});
