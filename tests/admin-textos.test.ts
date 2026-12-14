import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultList, defaultText } from '../src/lib/editable-texts';
import { publish } from '../src/lib/publish';
import { fetchPublishedTexts, siteWithTexts } from '../src/lib/site-loader';
import { discardText, editList, loadTexts, resetText, saveText } from '../src/lib/texts-repo';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import { POST as saveEndpoint } from '../src/pages/api/admin/textos/index';
import { POST as itemsEndpoint } from '../src/pages/api/admin/textos/items';
import SectionPage from '../src/pages/admin/textos/[seccion].astro';
import TextosIndex from '../src/pages/admin/textos/index.astro';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec(`TRUNCATE site_texts, audit_log, form_tokens; UPDATE site_state SET dirty = false, last_change_at = NULL, last_publish_at = NULL`); });

const A = 'ana@example.com';
const dirty = async () => (await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty;
const audit = () => t.db.query<{ actor: string; action: string; entity: string; entity_id: string | null; detail: Record<string, unknown> | null }>('SELECT actor, action, entity, entity_id, detail FROM audit_log ORDER BY id');
const row = async (key: string) => (await loadTexts(t.db)).get(key);
const HOOK = 'https://api.vercel.com/v1/integrations/deploy/prj_x/secret';
const ok = () => vi.fn(async () => new Response('{}', { status: 201 })) as unknown as typeof fetch;

describe('textos sueltos: borrador, restablecer, publicar', () => {
  it('guardar deja un BORRADOR (no toca lo publicado), audita y marca dirty en una sola sentencia', async () => {
    expect(await saveText(t.db, A, 'hero.title', '  Plantas pintadas a mano para vos  ')).toEqual({ ok: true, changed: true });
    // Se guarda con el espacio de no separar de la frase destacada original
    expect(await row('hero.title')).toMatchObject({ published: null, draft: 'Plantas pintadas a' + String.fromCharCode(160) + 'mano para vos', has_draft: true });
    expect(await dirty()).toBe(true);
    expect(await audit()).toEqual([{ actor: A, action: 'text_update', entity: 'site_text', entity_id: 'hero.title', detail: { from: defaultText('hero.title'), to: 'Plantas pintadas a' + String.fromCharCode(160) + 'mano para vos' } }]);
    expect((await fetchPublishedTexts({ env: {}, db: t.db }))).toEqual([]);
  });

  it('guardar el mismo valor no cambia nada (ni dirty ni auditoría)', async () => {
    expect(await saveText(t.db, A, 'what.heading', defaultText('what.heading'))).toEqual({ ok: true, changed: false });
    expect(await dirty()).toBe(false);
    expect(await audit()).toEqual([]);
  });

  it('rechaza claves fuera de la lista blanca y valores inválidos sin escribir', async () => {
    for (const key of ['brand.name', 'whatsapp.messages.hero', 'contact.whatsapp.0.phone', 'hero', '', '../x', 'hero.title%2f']) {
      expect(await saveText(t.db, A, key, 'x'), key).toMatchObject({ ok: false });
    }
    for (const bad of ['', '   ', '<b>x</b>', 'x'.repeat(400), 'a\u0000b']) expect(await saveText(t.db, A, 'hero.subtitle', bad), JSON.stringify(bad)).toMatchObject({ ok: false });
    expect((await t.db.query('SELECT 1 FROM site_texts'))).toEqual([]);
    expect(await dirty()).toBe(false);
  });

  it('el título tiene que seguir incluyendo la frase destacada', async () => {
    expect(await saveText(t.db, A, 'hero.title', 'Plantas con alma')).toMatchObject({ ok: false, error: expect.stringContaining('frase destacada') });
    expect(await saveText(t.db, A, 'hero.highlight', 'inventada')).toMatchObject({ ok: false });
    expect(await saveText(t.db, A, 'hero.highlight', 'con alma')).toMatchObject({ ok: false });
    expect(await saveText(t.db, A, 'hero.title', 'Macetas con alma')).toMatchObject({ ok: false });
    // Cambiar primero la frase al título actual y después ambas va por pasos válidos
    expect(await saveText(t.db, A, 'hero.highlight', 'Macetas')).toMatchObject({ ok: true });
    expect(await saveText(t.db, A, 'hero.title', 'Macetas con alma')).toMatchObject({ ok: true });
  });

  it('"Volver al texto original": con borrador queda sin override; con algo publicado deja un reset pendiente', async () => {
    await saveText(t.db, A, 'what.intro', 'Otro intro');
    expect(await resetText(t.db, A, 'what.intro')).toBe(true);
    expect(await row('what.intro')).toMatchObject({ published: null, draft: null, has_draft: false });
    expect(await resetText(t.db, A, 'what.intro')).toBe(false); // ya está así
    await t.db.query(`UPDATE site_texts SET published = to_jsonb('Publicado'::text) WHERE key = 'what.intro'`);
    expect(await resetText(t.db, A, 'what.intro')).toBe(true);
    expect(await row('what.intro')).toMatchObject({ published: 'Publicado', draft: null, has_draft: true }); // sigue publicado hasta publicar
    expect(await resetText(t.db, A, 'what.intro')).toBe(false); // ya hay un reset pendiente
    expect(await resetText(t.db, A, 'brand.name')).toBe(false);
    expect((await audit()).map((a) => a.action)).toEqual(['text_update', 'text_reset', 'text_reset']);
  });

  it('deshacer el cambio sin publicar vuelve a lo publicado', async () => {
    await t.db.query(`INSERT INTO site_texts (key, published, updated_by) VALUES ('what.intro', to_jsonb('Publicado'::text), 'x')`);
    await saveText(t.db, A, 'what.intro', 'Borrador nuevo');
    expect(await discardText(t.db, A, 'what.intro')).toBe(true);
    expect(await row('what.intro')).toMatchObject({ published: 'Publicado', draft: null, has_draft: false });
    expect(await discardText(t.db, A, 'what.intro')).toBe(false);
  });

  it('Publicar cambios promueve los borradores en la misma sentencia que reserva el turno; el cron no', async () => {
    await saveText(t.db, A, 'contact.heading', 'Charlemos');
    await saveText(t.db, A, 'what.intro', 'Otro intro');
    await resetText(t.db, A, 'what.intro'); // vuelve al original: no queda nada pendiente en esa clave
    // El cron (sin promoteTexts) reconstruye pero no publica borradores
    expect(await publish(t.db, { hookUrl: HOOK, actor: 'cron', onlyIfDirty: false, fetchImpl: ok() })).toEqual({ status: 'published' });
    expect(await fetchPublishedTexts({ env: {}, db: t.db })).toEqual([]);
    await t.pg.exec(`UPDATE site_state SET last_publish_at = NULL, dirty = true`);
    const f = ok();
    expect(await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: f })).toEqual({ status: 'published' });
    expect(await fetchPublishedTexts({ env: {}, db: t.db })).toEqual([{ key: 'contact.heading', value: 'Charlemos' }]);
    expect(await row('contact.heading')).toMatchObject({ published: 'Charlemos', draft: null, has_draft: false });
    const log = await audit();
    expect(log.find((a) => a.action === 'texts_publish')).toMatchObject({ actor: A, entity: 'site_text', detail: { keys: ['contact.heading'] } });
  });

  it('un reset publicado deja de superponer el texto (vuelve el original)', async () => {
    await saveText(t.db, A, 'contact.heading', 'Charlemos');
    await t.pg.exec(`UPDATE site_state SET dirty = true`);
    await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() });
    await resetText(t.db, A, 'contact.heading');
    expect(await fetchPublishedTexts({ env: {}, db: t.db })).toHaveLength(1); // todavía publicado
    await t.pg.exec(`UPDATE site_state SET dirty = true, last_publish_at = NULL`);
    await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() });
    expect(await fetchPublishedTexts({ env: {}, db: t.db })).toEqual([]);
  });

  it('si no gana el turno (cooldown) los borradores siguen siendo borradores', async () => {
    await saveText(t.db, A, 'contact.heading', 'Charlemos');
    await t.pg.exec(`UPDATE site_state SET last_publish_at = now()`);
    expect((await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() })).status).toBe('cooldown');
    expect(await row('contact.heading')).toMatchObject({ published: null, has_draft: true });
  });
});

describe('listas: testimonios y preguntas', () => {
  const fields = { quote: 'Quedaron hermosas', name: 'Lucía', detail: 'Macetas' };
  const token = () => randomBytes(18).toString('base64url');
  const draftList = async (key = 'clients.items') => ((await row(key))!.draft as { id: string; quote?: string; hidden: boolean }[]);

  it('alta: copia los originales, agrega el nuevo al final, audita y marca dirty', async () => {
    expect(await editList(t.db, A, 'clients', { op: 'add', fields, token: token() })).toEqual({ ok: true });
    const list = await draftList();
    expect(list).toHaveLength(defaultList('clients').length + 1);
    expect(list.at(-1)).toMatchObject({ ...fields, hidden: false, mock: false });
    expect(list.at(-1)!.id).toMatch(/^[a-f0-9]{10}$/);
    expect(await dirty()).toBe(true);
    expect((await audit())[0]).toMatchObject({ action: 'text_item_add', entity_id: 'clients.items' });
  });

  it('el alta es idempotente por token (doble clic) y valida los campos', async () => {
    const tk = token();
    expect(await editList(t.db, A, 'faq', { op: 'add', fields: { q: '¿Aceptan tarjeta?', a: 'Sí' }, token: tk })).toEqual({ ok: true });
    expect(await editList(t.db, A, 'faq', { op: 'add', fields: { q: '¿Aceptan tarjeta?', a: 'Sí' }, token: tk })).toEqual({ ok: false, reason: 'duplicate' });
    expect(await draftList('faq.items')).toHaveLength(defaultList('faq').length + 1);
    const bad = await editList(t.db, A, 'faq', { op: 'add', fields: { q: '', a: '<b>x</b>' }, token: token() });
    expect(bad).toMatchObject({ ok: false, reason: 'invalid', errors: { q: expect.any(String), a: expect.stringContaining('etiquetas') } });
  });

  it('editar: cambia solo ese ítem, saca la marca de ejemplo y no reescribe si no cambió nada', async () => {
    expect(await editList(t.db, A, 'clients', { op: 'update', id: 'o1', fields })).toEqual({ ok: true });
    const [first, second] = (await draftList()) as unknown as { id: string; quote: string; mock: boolean }[];
    expect(first).toMatchObject({ id: 'o1', ...fields, mock: false });
    expect(second).toMatchObject({ id: 'o2', mock: true });
    expect(await editList(t.db, A, 'clients', { op: 'update', id: 'o1', fields })).toEqual({ ok: false, reason: 'unchanged' });
    expect(await editList(t.db, A, 'clients', { op: 'update', id: 'zz', fields })).toEqual({ ok: false, reason: 'notfound' });
  });

  it('ordenar: sube y baja, y los extremos no se mueven', async () => {
    expect(await editList(t.db, A, 'faq', { op: 'move', id: 'o1', dir: 1 })).toEqual({ ok: true });
    expect((await draftList('faq.items')).slice(0, 2).map((i) => i.id)).toEqual(['o2', 'o1']);
    expect(await editList(t.db, A, 'faq', { op: 'move', id: 'o2', dir: -1 })).toEqual({ ok: false, reason: 'unchanged' });
    expect(await editList(t.db, A, 'faq', { op: 'move', id: 'o1', dir: -1 })).toEqual({ ok: true });
    expect((await draftList('faq.items')).slice(0, 2).map((i) => i.id)).toEqual(['o1', 'o2']);
  });

  it('ocultar, mostrar y borrar (el contenido borrado queda en la auditoría)', async () => {
    expect(await editList(t.db, A, 'clients', { op: 'hide', id: 'o2', hidden: true })).toEqual({ ok: true });
    expect((await draftList()).find((i) => i.id === 'o2')!.hidden).toBe(true);
    expect(await editList(t.db, A, 'clients', { op: 'hide', id: 'o2', hidden: true })).toEqual({ ok: false, reason: 'unchanged' });
    expect(await editList(t.db, A, 'clients', { op: 'hide', id: 'o2', hidden: false })).toEqual({ ok: true });
    expect(await editList(t.db, A, 'clients', { op: 'remove', id: 'o3' })).toEqual({ ok: true });
    expect((await draftList()).map((i) => i.id)).toEqual(['o1', 'o2']);
    const removed = (await audit()).find((a) => a.action === 'text_item_remove')!;
    expect(removed.detail).toMatchObject({ list: 'clients', item: { id: 'o3', quote: expect.stringContaining('souvenirs') } });
  });

  it('detecta ediciones simultáneas (rev): la segunda recibe conflicto y no pisa a la primera', async () => {
    await editList(t.db, A, 'faq', { op: 'move', id: 'o1', dir: 1 });
    // Otra persona guarda entre que esta lee la lista y la escribe
    const racing = {
      query: async <T,>(text: string, params?: unknown[]) => {
        const rows = await t.db.query<T>(text, params);
        if (text.startsWith('SELECT key, published')) await t.db.query(`UPDATE site_texts SET rev = rev + 1 WHERE key = 'faq.items'`);
        return rows;
      },
    };
    expect(await editList(racing, 'vivi@example.com', 'faq', { op: 'hide', id: 'o3', hidden: true })).toEqual({ ok: false, reason: 'conflict' });
    expect((await draftList('faq.items')).find((i) => i.id === 'o3')!.hidden).toBe(false);
    // Con un alta y token, el conflicto libera el token para reintentar
    const tk = token();
    expect(await editList(racing, A, 'faq', { op: 'add', fields: { q: '¿Otra?', a: 'Sí' }, token: tk })).toEqual({ ok: false, reason: 'conflict' });
    expect(await editList(t.db, A, 'faq', { op: 'add', fields: { q: '¿Otra?', a: 'Sí' }, token: tk })).toEqual({ ok: true });
  });

  it('límite de elementos y volver a la lista original', async () => {
    for (let i = 0; i < 9; i++) expect(await editList(t.db, A, 'clients', { op: 'add', fields, token: token() })).toEqual({ ok: true });
    expect(await editList(t.db, A, 'clients', { op: 'add', fields, token: token() })).toEqual({ ok: false, reason: 'limit' });
    expect(await editList(t.db, A, 'clients', { op: 'reset' })).toEqual({ ok: true });
    expect(await row('clients.items')).toMatchObject({ draft: null, has_draft: false });
    expect(await editList(t.db, A, 'clients', { op: 'reset' })).toEqual({ ok: false, reason: 'unchanged' });
  });
});

describe('loader del build (overlay)', () => {
  const base = (data: unknown) => ({
    name: 'base',
    load: async (ctx: { store: { set: (e: unknown) => void } }) => { ctx.store.set({ id: 'es', data, digest: 'x' }); },
  });
  const makeCtx = () => {
    const entries = new Map<string, { id: string; data: unknown }>();
    const warnings: string[] = [];
    return {
      entries, warnings,
      ctx: {
        store: { clear: () => entries.clear(), set: (e: { id: string; data: unknown }) => { entries.set(e.id, e); return true; }, get: (id: string) => entries.get(id) },
        parseData: async ({ data }: { data: unknown }) => data,
        generateDigest: (v: string) => String(v.length),
        logger: { warn: (m: string) => warnings.push(m) },
      },
    };
  };
  const es = { hero: { title: 'Original' } };

  it('sin base configurada deja es.json tal cual y no abre ninguna conexión', async () => {
    vi.resetModules();
    const { ctx, entries } = makeCtx();
    h.db = null;
    await siteWithTexts(base(es) as never, () => ({})).load(ctx as never);
    expect(entries.get('es')!.data).toEqual(es);
  });

  it('un valor publicado que rompe el esquema se ignora con aviso y no tumba el build', async () => {
    // Con el sitio completo: un texto válido pasa, uno inválido se descarta
    const { siteSchema } = await import('../src/lib/schemas');
    const full = siteSchema.parse((await import('../src/content/site/es.json')).default);
    await t.db.query(`INSERT INTO site_texts (key, published, updated_by) VALUES ('contact.heading', to_jsonb('Charlemos'::text), 'x'), ('hero.subtitle', to_jsonb('<script>x</script>'::text), 'x')`);
    h.db = t.db;
    const { ctx, entries, warnings } = makeCtx();
    await siteWithTexts(base(full) as never, () => ({ DATABASE_URL_RO: 'postgres://ro' })).load(ctx as never);
    const out = entries.get('es')!.data as typeof full;
    expect(out.contact.heading).toBe('Charlemos');
    expect(out.hero.subtitle).toBe(full.hero.subtitle);
    expect(warnings.join()).toContain('hero.subtitle');
  });

  it('si falta la migración 004 el error lo dice claro', async () => {
    const missing = { query: async () => { throw Object.assign(new Error('relation does not exist'), { code: '42P01' }); } };
    await expect(fetchPublishedTexts({ env: {}, db: missing })).rejects.toThrow('004_site_texts');
  });
});

// ---------------------------------------------------------------------------
// Endpoints y páginas
// ---------------------------------------------------------------------------
const ORIGIN = 'https://visanvi.example';
const user = { email: A, tokenHash: 'h' };
async function post(handler: (c: never) => Response | Promise<Response>, path: string, form: Record<string, string> | null, locals: object = { user }) {
  const url = new URL(ORIGIN + path);
  const headers: Record<string, string> = { origin: ORIGIN };
  if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
  const request = new Request(url, { method: 'POST', headers, body: form ? new URLSearchParams(form).toString() : undefined });
  const jar = fakeJar();
  const res = await handler({ request, url, params: {}, locals, cookies: jar.jar } as never);
  return { res, jar };
}

describe('endpoint de textos sueltos', () => {
  it('guardar redirige 303 a la sección con el aviso y deja un borrador', async () => {
    const { res } = await post(saveEndpoint, '/api/admin/textos', { key: 'hero.subtitle', accion: 'guardar', value: 'Hola desde el panel' });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/textos/portada?ok=guardado#t-hero-subtitle');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect((await row('hero.subtitle'))!.draft).toBe('Hola desde el panel');
  });

  it('error de validación: no escribe y deja el mensaje en la cookie de un solo uso', async () => {
    const { res, jar } = await post(saveEndpoint, '/api/admin/textos', { key: 'hero.subtitle', accion: 'guardar', value: '<b>x</b>' });
    expect(res.headers.get('Location')).toBe('/admin/textos/portada#t-hero-subtitle');
    expect(jar.sets[0]).toMatchObject({ name: '__Host-flash', options: { httpOnly: true } });
    expect(await row('hero.subtitle')).toBeUndefined();
  });

  it('original y descartar', async () => {
    await saveText(t.db, A, 'what.heading', 'Otro');
    let r = await post(saveEndpoint, '/api/admin/textos', { key: 'what.heading', accion: 'original', value: '' });
    expect(r.res.headers.get('Location')).toBe('/admin/textos/que-hacemos?ok=original#t-what-heading');
    r = await post(saveEndpoint, '/api/admin/textos', { key: 'what.heading', accion: 'descartar' });
    expect(r.res.headers.get('Location')).toContain('ok=sin_cambios');
  });

  it('claves fuera de la lista blanca, acciones raras y cuerpos inválidos son 400; sin usuario 401', async () => {
    for (const key of ['brand.name', 'whatsapp.messages.hero', '../admin', 'hero.title%2f', 'hero.__proto__', '']) {
      expect((await post(saveEndpoint, '/api/admin/textos', { key, accion: 'guardar', value: 'x' })).res.status, key).toBe(400);
    }
    expect((await post(saveEndpoint, '/api/admin/textos', { key: 'hero.title', accion: 'borrar', value: 'x' })).res.status).toBe(400);
    expect((await post(saveEndpoint, '/api/admin/textos', null)).res.status).toBe(400);
    expect((await post(saveEndpoint, '/api/admin/textos', { key: 'hero.subtitle', accion: 'guardar', value: 'x' }, {})).res.status).toBe(401);
    expect((await t.db.query('SELECT 1 FROM site_texts'))).toEqual([]);
  });
});

describe('endpoint de listas', () => {
  const add = (extra: Record<string, string> = {}) => ({ lista: 'clients', accion: 'agregar', form_token: randomBytes(18).toString('base64url'), quote: 'Hermoso', name: 'Ana', detail: 'Macetas', ...extra });

  it('alta con token, doble envío y errores con cookie', async () => {
    const form = add();
    let r = await post(itemsEndpoint, '/api/admin/textos/items', form);
    expect(r.res.headers.get('Location')).toBe('/admin/textos/clientes?ok=agregado');
    r = await post(itemsEndpoint, '/api/admin/textos/items', form);
    expect(r.res.headers.get('Location')).toBe('/admin/textos/clientes?ok=duplicado');
    r = await post(itemsEndpoint, '/api/admin/textos/items', add({ quote: '' }));
    expect(r.res.headers.get('Location')).toBe('/admin/textos/clientes#nuevo');
    expect(r.jar.sets).toHaveLength(1);
    expect(Number((await t.db.query<{ n: number }>(`SELECT count(*) AS n FROM audit_log WHERE action = 'text_item_add'`))[0]!.n)).toBe(1);
  });

  it('el alta sin token válido es 400', async () => {
    expect((await post(itemsEndpoint, '/api/admin/textos/items', add({ form_token: 'corto' }))).res.status).toBe(400);
    const { form_token: _t, ...sin } = add();
    expect((await post(itemsEndpoint, '/api/admin/textos/items', sin)).res.status).toBe(400);
  });

  it('ids inválidos (%2f, %25, .., mayúsculas, largos) y listas desconocidas son 400', async () => {
    for (const id of ['', '../x', '%2f', 'a%25b', 'o1/../o2', 'O1', 'x'.repeat(40), 'a b']) {
      for (const accion of ['guardar', 'subir', 'bajar', 'ocultar', 'mostrar', 'borrar']) {
        expect((await post(itemsEndpoint, '/api/admin/textos/items', { lista: 'faq', accion, id, q: 'x', a: 'y' })).res.status, `${accion} ${id}`).toBe(400);
      }
    }
    for (const lista of ['', 'brand', 'clients.items', '../faq']) expect((await post(itemsEndpoint, '/api/admin/textos/items', { lista, accion: 'original' })).res.status, lista).toBe(400);
    expect((await post(itemsEndpoint, '/api/admin/textos/items', { lista: 'faq', accion: 'explotar' })).res.status).toBe(400);
    expect((await t.db.query('SELECT 1 FROM site_texts'))).toEqual([]);
  });

  it('un id con forma válida pero inexistente avisa que no existe', async () => {
    const r = await post(itemsEndpoint, '/api/admin/textos/items', { lista: 'faq', accion: 'borrar', id: 'zz99' });
    expect(r.res.headers.get('Location')).toBe('/admin/textos/preguntas?ok=noexiste');
  });

  it('subir, bajar, ocultar y borrar redirigen con su aviso', async () => {
    const go = async (accion: string, id = 'o2') => (await post(itemsEndpoint, '/api/admin/textos/items', { lista: 'faq', accion, id })).res.headers.get('Location');
    expect(await go('bajar')).toBe('/admin/textos/preguntas?ok=movido#i-o2');
    expect(await go('subir')).toBe('/admin/textos/preguntas?ok=movido#i-o2');
    expect(await go('ocultar')).toBe('/admin/textos/preguntas?ok=oculto#i-o2');
    expect(await go('mostrar')).toBe('/admin/textos/preguntas?ok=visible#i-o2');
    expect(await go('borrar')).toBe('/admin/textos/preguntas?ok=borrado');
  });
});

describe('páginas de /admin/textos', () => {
  const render = async (page: never, path: string, params: Record<string, string>, locals: object = { user }) => {
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const res = await c.renderToResponse(page, { request: new Request(`http://localhost:4321${path}`), locals, params });
    return { res, html: await res.text() };
  };

  it('sin sesión redirige; sección inexistente o con forma rara es 404 sin tocar la base', async () => {
    expect((await render(SectionPage as never, '/admin/textos/portada', { seccion: 'portada' }, {})).res.status).toBe(302);
    expect((await render(TextosIndex as never, '/admin/textos', {}, {})).res.status).toBe(302);
    for (const seccion of ['../admin', '%2f', 'PORTADA', 'nope']) expect((await render(SectionPage as never, '/admin/textos/x', { seccion })).res.status, seccion).toBe(404);
  });

  it('la sección muestra un formulario por campo, con etiqueta, contador, estado y botones sin JS', async () => {
    await saveText(t.db, A, 'hero.subtitle', 'Subtítulo nuevo');
    const { res, html } = await render(SectionPage as never, '/admin/textos/portada', { seccion: 'portada' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(html).toContain('Título principal de la portada');
    expect(html).toMatch(/<form method="post" action="\/api\/admin\/textos"[^>]*id="t-hero-subtitle"/);
    expect(html).toContain('Cambiado, sin publicar');
    expect(html).toContain('Subtítulo nuevo');
    expect(html).toContain('Volver al texto original');
    expect(html).toContain('Ver cómo queda');
    expect(html).toContain('href="/admin/vista-previa"');
    expect(html).toMatch(/maxlength="300"/);
    expect(html).not.toContain('whatsapp.messages');
    expect(html).not.toMatch(/\sstyle=|<style/);
  });

  it('muestra el error del campo con aria-invalid y conserva lo escrito (escapado)', async () => {
    const { jar } = await post(saveEndpoint, '/api/admin/textos', { key: 'hero.subtitle', accion: 'guardar', value: '<b>"hola"</b>' });
    const cookie = jar.sets[0]!;
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const res = await c.renderToResponse(SectionPage as never, { request: new Request(`${ORIGIN}/admin/textos/portada`, { headers: { cookie: `__Host-flash=${cookie.value}` } }), locals: { user }, params: { seccion: 'portada' } });
    const html = await res.text();
    expect(res.status).toBe(422);
    expect(html).toContain('No uses etiquetas');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('&lt;b&gt;&quot;hola&quot;&lt;/b&gt;');
    expect(html).not.toContain('<b>"hola"');
  });

  it('clientes y preguntas listan los ítems con orden, ocultar, borrar y el alta con token', async () => {
    const c = await render(SectionPage as never, '/admin/textos/clientes', { seccion: 'clientes' });
    expect(c.html).toContain('Mensajes de clientes');
    expect(c.html).toMatch(/name="form_token" value="[A-Za-z0-9_-]{22,}"/);
    expect(c.html).toContain('Ejemplo');
    expect(c.html).toContain('Agregar un mensaje');
    const f = await render(SectionPage as never, '/admin/textos/preguntas', { seccion: 'preguntas' });
    expect(f.html).toContain('Preguntas y respuestas');
    expect(f.html).toContain('[Editar]');
    for (const a of ['subir', 'bajar', 'ocultar', 'borrar']) expect(f.html).toContain(`value="${a}"`);
  });

  it('el índice lista las secciones y marca las que tienen cambios', async () => {
    await saveText(t.db, A, 'contact.heading', 'Charlemos');
    const { html } = await render(TextosIndex as never, '/admin/textos', {});
    for (const s of ['Portada', 'Qué hacemos', 'Cómo encargar', 'Preguntas frecuentes', 'Contacto']) expect(html).toContain(s);
    expect(html).toContain('Con cambios sin publicar');
  });
});
