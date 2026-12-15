import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultList, defaultText } from '../src/lib/editable-texts';
import { publish } from '../src/lib/publish';
import { fetchPublishedTexts, siteWithTexts } from '../src/lib/site-loader';
import { discardText, editList, loadTexts, resetText, saveText } from '../src/lib/texts-repo';
import { fakeJar } from './helpers/http';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown, real: false, connections: 0 }));
// getDb de mentira salvo cuando `real`: ahí corre el de verdad (con el driver de Neon reemplazado por un contador de conexiones)
vi.mock('../src/lib/db', async (orig) => {
  const real = await orig<typeof import('../src/lib/db')>();
  return { ...real, getDb: async (kind: 'ro' | 'rw', env: Record<string, string | undefined>) => (h.real ? real.getDb(kind, env) : h.db) };
});
vi.mock('@neondatabase/serverless', () => ({ neon: () => { h.connections++; throw new Error('se abrió una conexión'); } }));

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
    await t.pg.exec(`UPDATE site_state SET last_publish_at = NULL`);
    const f = ok();
    expect(await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: f })).toEqual({ status: 'published' });
    expect(await fetchPublishedTexts({ env: {}, db: t.db })).toEqual([{ key: 'contact.heading', value: 'Charlemos' }]);
    expect(await row('contact.heading')).toMatchObject({ published: 'Charlemos', draft: null, has_draft: false });
    const log = await audit();
    expect(log.find((a) => a.action === 'texts_publish')).toMatchObject({ actor: A, entity: 'site_text', detail: { keys: ['contact.heading'] } });
  });

  it('un reset publicado deja de superponer el texto (vuelve el original)', async () => {
    await saveText(t.db, A, 'contact.heading', 'Charlemos');
    await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() });
    await resetText(t.db, A, 'contact.heading');
    expect(await fetchPublishedTexts({ env: {}, db: t.db })).toHaveLength(1); // todavía publicado
    await t.pg.exec(`UPDATE site_state SET last_publish_at = NULL`);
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
    expect(bad).toMatchObject({ ok: false, reason: 'invalid', errors: { q: expect.any(String), a: expect.stringContaining('sin códigos') } });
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

describe('el cron no esconde los textos en borrador', () => {
  it('después del cron el panel sigue mostrando cambios sin publicar y Publicar cambios los promueve', async () => {
    const { getSiteState } = await import('../src/lib/publish');
    await saveText(t.db, A, 'contact.heading', 'Charlemos');
    expect(await publish(t.db, { hookUrl: HOOK, actor: 'cron', onlyIfDirty: false, fetchImpl: ok() })).toEqual({ status: 'published' });
    expect((await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty).toBe(true); // el cron no lo limpia
    expect((await getSiteState(t.db)).dirty).toBe(true);
    await t.pg.exec(`UPDATE site_state SET last_publish_at = NULL`);
    expect(await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() })).toEqual({ status: 'published' });
    expect(await row('contact.heading')).toMatchObject({ published: 'Charlemos', has_draft: false });
    expect((await getSiteState(t.db)).dirty).toBe(false);
    await t.pg.exec(`UPDATE site_state SET last_publish_at = NULL`);
    expect((await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() })).status).toBe('nothing_to_publish');
  });

  it('un borrador solo (sin dirty) igual se puede publicar, y también se ve en el banner del panel', async () => {
    const { getSiteState } = await import('../src/lib/publish');
    await t.db.query(`INSERT INTO site_texts (key, draft, has_draft, updated_by) VALUES ('what.intro', to_jsonb('Intro nuevo'::text), true, 'x')`);
    expect((await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty).toBe(false);
    expect((await getSiteState(t.db)).dirty).toBe(true);
    expect(await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() })).toEqual({ status: 'published' });
    expect(await row('what.intro')).toMatchObject({ published: 'Intro nuevo' });
  });

  it('carrera: un guardado que llega después de promover queda en borrador y la publicación no lo borra ni limpia dirty', async () => {
    const { getSiteState } = await import('../src/lib/publish');
    await saveText(t.db, A, 'contact.heading', 'Charlemos');
    // El hook "tarda": mientras responde, otra persona guarda otro texto
    const slow = vi.fn(async () => { await saveText(t.db, 'vivi@example.com', 'what.intro', 'Guardado durante la publicación'); return new Response('{}', { status: 201 }); });
    expect(await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: slow as never })).toEqual({ status: 'published' });
    expect(await row('contact.heading')).toMatchObject({ published: 'Charlemos', has_draft: false });
    expect(await row('what.intro')).toMatchObject({ published: null, draft: 'Guardado durante la publicación', has_draft: true });
    expect((await getSiteState(t.db)).dirty).toBe(true);
    // Guardado y publicación en paralelo: pase lo que pase, nada se pierde y lo pendiente sigue visible
    await t.pg.exec(`TRUNCATE site_texts; UPDATE site_state SET last_publish_at = NULL`);
    await saveText(t.db, A, 'contact.heading', 'Uno');
    await Promise.all([
      publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() }),
      saveText(t.db, 'vivi@example.com', 'contact.heading', 'Dos'),
    ]);
    const r = (await row('contact.heading'))!;
    expect(r.has_draft || r.published === 'Dos' || r.published === 'Uno').toBe(true);
    expect([r.published, r.draft].filter(Boolean).length).toBeGreaterThan(0);
    if (r.has_draft) expect((await getSiteState(t.db)).dirty).toBe(true);
  });
});

describe('título y frase destacada van de a par', () => {
  it('volver al original y deshacer actúan sobre las dos claves', async () => {
    await saveText(t.db, A, 'hero.highlight', 'Macetas');
    await saveText(t.db, A, 'hero.title', 'Macetas con alma');
    expect(await row('hero.highlight')).toMatchObject({ has_draft: true });
    expect(await row('hero.title')).toMatchObject({ has_draft: true });
    expect(await resetText(t.db, A, 'hero.highlight')).toBe(true);
    expect(await row('hero.title')).toMatchObject({ draft: null, has_draft: false });
    expect(await row('hero.highlight')).toMatchObject({ draft: null, has_draft: false });
    await saveText(t.db, A, 'hero.highlight', 'Macetas');
    await saveText(t.db, A, 'hero.title', 'Macetas con alma');
    expect(await discardText(t.db, A, 'hero.title')).toBe(true);
    expect((await t.db.query('SELECT 1 FROM site_texts WHERE has_draft'))).toEqual([]);
    const log = await audit();
    expect(log.filter((a) => a.action === 'text_reset')).toHaveLength(2); // una fila de auditoría por clave
    expect(log.find((a) => a.action === 'text_reset')!.detail).toMatchObject({ before: expect.any(String) });
  });

  it('dos guardados simultáneos del par: el segundo se rechaza y el par queda coherente', async () => {
    // Entre que se lee el estado y se escribe, la otra persona guarda la otra clave
    const racing = { query: async <T,>(text: string, params?: unknown[]) => {
      const rows = await t.db.query<T>(text, params);
      if (text.startsWith('SELECT key, published')) await saveText(t.db, 'vivi@example.com', 'hero.highlight', 'Macetas');
      return rows;
    } };
    const r = await saveText(racing, A, 'hero.title', 'Macetas pintadas a mano');
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('Otra persona') });
    expect(await row('hero.title')).toBeUndefined();
    expect(await row('hero.highlight')).toMatchObject({ draft: 'Macetas' });
  });

  it('publicar no promueve un par incoherente (se chequea en la misma sentencia) pero sí el resto', async () => {
    await t.db.query(`INSERT INTO site_texts (key, draft, has_draft, updated_by) VALUES ('hero.title', to_jsonb('Plantas con alma'::text), true, 'x'), ('hero.highlight', to_jsonb('pintadas a mano'::text), true, 'x'), ('contact.heading', to_jsonb('Charlemos'::text), true, 'x')`);
    expect(await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() })).toEqual({ status: 'published' });
    expect(await row('contact.heading')).toMatchObject({ published: 'Charlemos' });
    expect(await row('hero.title')).toMatchObject({ published: null, has_draft: true });
    expect(await row('hero.highlight')).toMatchObject({ published: null, has_draft: true });
    const { getSiteState } = await import('../src/lib/publish');
    expect((await getSiteState(t.db)).dirty).toBe(true); // sigue pendiente
  });

  it('un par coherente con U+00A0 vs espacio sí se promueve', async () => {
    await t.db.query(`INSERT INTO site_texts (key, draft, has_draft, updated_by) VALUES ('hero.title', to_jsonb($1::text), true, 'x')`, [`Macetas pintadas a mano y más`]);
    expect(await publish(t.db, { hookUrl: HOOK, actor: A, onlyIfDirty: true, promoteTexts: true, fetchImpl: ok() })).toEqual({ status: 'published' });
    expect(await row('hero.title')).toMatchObject({ published: 'Macetas pintadas a mano y más', has_draft: false });
  });
});

describe('listas: auditoría de "volver al original" y altas en paralelo', () => {
  const fields = { quote: 'Hermoso', name: 'Ana', detail: 'Macetas' };
  it('volver a la lista original guarda en la auditoría lo que había', async () => {
    await editList(t.db, A, 'faq', { op: 'add', fields: { q: '¿Nueva?', a: 'Sí' }, token: randomBytes(18).toString('base64url') });
    expect(await editList(t.db, A, 'faq', { op: 'reset' })).toEqual({ ok: true });
    const entry = (await audit()).find((a) => a.action === 'text_reset')!;
    expect(entry.entity_id).toBe('faq.items');
    const before = (entry.detail as { before: { q: string }[] }).before;
    expect(before.at(-1)).toMatchObject({ q: '¿Nueva?' });
    expect(before).toHaveLength(defaultList('faq').length + 1);
  });

  it('una lista que nunca se publicó vuelve al original y deja de figurar como cambiada', async () => {
    await editList(t.db, A, 'clients', { op: 'hide', id: 'o1', hidden: true });
    expect(await discardText(t.db, A, 'clients.items')).toBe(true);
    expect((await t.db.query('SELECT 1 FROM site_texts WHERE has_draft'))).toEqual([]);
  });

  it('dos altas en paralelo con el mismo token: una gana, la otra es duplicado y NO libera el token', async () => {
    const tk = randomBytes(18).toString('base64url');
    const add = () => editList(t.db, A, 'clients', { op: 'add', fields, token: tk });
    const results = await Promise.all([add(), add()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'duplicate' }]);
    expect((await t.db.query('SELECT 1 FROM form_tokens'))).toHaveLength(1);
    expect(((await row('clients.items'))!.draft as unknown[]).length).toBe(defaultList('clients').length + 1);
    // Y un tercer envío tardío sigue siendo duplicado
    expect(await add()).toEqual({ ok: false, reason: 'duplicate' });
  });

  it('si el claim lo hizo la sentencia perdedora por conflicto de rev, solo ese token se libera', async () => {
    const tkWinner = randomBytes(18).toString('base64url');
    await editList(t.db, A, 'clients', { op: 'add', fields, token: tkWinner });
    const racing = { query: async <T,>(text: string, params?: unknown[]) => {
      const rows = await t.db.query<T>(text, params);
      if (text.startsWith('SELECT key, published')) await t.db.query(`UPDATE site_texts SET rev = rev + 1 WHERE key = 'clients.items'`);
      return rows;
    } };
    const tkLoser = randomBytes(18).toString('base64url');
    expect(await editList(racing, A, 'clients', { op: 'add', fields, token: tkLoser })).toEqual({ ok: false, reason: 'conflict' });
    const hashes = (await t.db.query<{ token_hash: string }>('SELECT token_hash FROM form_tokens')).length;
    expect(hashes).toBe(1); // el del ganador sigue; el del perdedor se liberó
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

  it('sin base configurada deja es.json tal cual y no abre ninguna conexión (getDb real, driver de Neon espiado)', async () => {
    const { ctx, entries } = makeCtx();
    h.real = true; h.connections = 0;
    try {
      await siteWithTexts(base(es) as never, () => ({})).load(ctx as never);
      expect(entries.get('es')!.data).toEqual(es);
      expect(h.connections).toBe(0);
      // Contraprueba: con DATABASE_URL_RO sí intenta conectarse (el driver espiado lo cuenta y falla)
      await expect(siteWithTexts(base(es) as never, () => ({ DATABASE_URL_RO: 'postgres://ro@h/db' })).load(makeCtx().ctx as never)).rejects.toThrow('se abrió una conexión');
      expect(h.connections).toBe(1);
    } finally { h.real = false; }
  });

  it('un error de permisos sobre la vista se explica claro (42501)', async () => {
    const denied = { query: async () => { throw Object.assign(new Error('permission denied'), { code: '42501' }); } };
    await expect(fetchPublishedTexts({ env: {}, db: denied })).rejects.toThrow('GRANT SELECT ON v_public_texts');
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
  const sectionForm = (o: Record<string, string> = {}) => ({ modo: 'guardar-seccion', seccion: 'portada', form_token: randomBytes(18).toString('base64url'), 'v.hero.subtitle': 'Hola desde el panel', 'rev.hero.subtitle': '0', ...o });

  it('guardar varios redirige 303 a la sección con el aviso y deja un borrador', async () => {
    const { res } = await post(saveEndpoint, '/api/admin/textos', sectionForm());
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin/textos/portada?ok=seccion');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect((await row('hero.subtitle'))!.draft).toBe('Hola desde el panel');
  });

  it('error de validación: no escribe y deja el mensaje en la cookie de un solo uso', async () => {
    const { res, jar } = await post(saveEndpoint, '/api/admin/textos', sectionForm({ 'v.hero.subtitle': '<b>x</b>' }));
    expect(res.headers.get('Location')).toBe('/admin/textos/portada');
    expect(jar.sets[0]).toMatchObject({ name: '__Host-flash', options: { httpOnly: true } });
    expect(await row('hero.subtitle')).toBeUndefined();
  });

  it('claves fuera de la lista blanca, el guardado de un solo texto retirado y cuerpos inválidos son 400; sin usuario 401', async () => {
    for (const key of ['brand.name', 'whatsapp.messages.hero', '../admin', 'hero.title%2f', 'hero.__proto__', '']) {
      expect((await post(saveEndpoint, '/api/admin/textos', sectionForm({ 'v.hero.subtitle': 'x', [`v.${key}`]: 'x', [`rev.${key}`]: '0' }))).res.status, key).toBe(400);
    }
    for (const accion of ['guardar', 'siguiente', 'original', 'descartar', 'borrar']) {
      expect((await post(saveEndpoint, '/api/admin/textos', { key: 'hero.title', accion, value: 'x' })).res.status, accion).toBe(400);
    }
    expect((await post(saveEndpoint, '/api/admin/textos', null)).res.status).toBe(400);
    expect((await post(saveEndpoint, '/api/admin/textos', sectionForm(), {})).res.status).toBe(401);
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
    expect(await go('bajar')).toBe('/admin/textos/preguntas?ok=movido&i=o2#i-o2');
    expect(await go('subir')).toBe('/admin/textos/preguntas?ok=movido&i=o2#i-o2');
    expect(await go('ocultar')).toBe('/admin/textos/preguntas?ok=oculto&i=o2#i-o2');
    expect(await go('mostrar')).toBe('/admin/textos/preguntas?ok=visible&i=o2#i-o2');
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

  it('la sección es el editor en línea con el valor actual y sin lista de textos ni formulario por texto', async () => {
    await saveText(t.db, A, 'hero.subtitle', 'Subtítulo nuevo');
    const { res, html } = await render(SectionPage as never, '/admin/textos/portada', { seccion: 'portada' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(html).toContain('data-editor'); // el editor en línea y su barra de guardar
    expect(html).toMatch(/data-key="hero\.subtitle"[^>]*data-base="Subtítulo nuevo"/);
    for (const w of ['Editar con formulario', 'Cambiar este texto', 'Cambiado, todavía no se ve', 'Texto 3 de 5', 'hero-subtitle"', 'href="/admin/textos/portada/']) expect(html, w).not.toContain(w);
    expect(html).not.toContain('<form method="post" action="/api/admin/textos" class="paper');
    expect(html).toContain('href="/admin/vista-previa?desde=portada#hero-title"');
    expect(html).not.toContain('whatsapp.messages');
    expect(html).not.toMatch(/\sstyle=|<style/);
  });

  it('muestra el error del texto en el editor y conserva lo escrito (escapado)', async () => {
    const { jar } = await post(saveEndpoint, '/api/admin/textos', { modo: 'guardar-seccion', seccion: 'portada', form_token: randomBytes(18).toString('base64url'), 'v.hero.subtitle': '<b>"hola"</b>', 'rev.hero.subtitle': '0' });
    const cookie = jar.sets[0]!;
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const res = await c.renderToResponse(SectionPage as never, { request: new Request(`${ORIGIN}/admin/textos/portada`, { headers: { cookie: `__Host-flash=${cookie.value}` } }), locals: { user }, params: { seccion: 'portada' } });
    const html = await res.text();
    expect(res.status).toBe(422);
    expect(html).toContain('Escribí solo texto, sin códigos raros');
    expect(html).toContain('data-value="<b>&quot;hola&quot;</b>"'); // dentro de un atributo: la comilla escapada no deja salir de él y el script lo lee como texto
    expect(html).not.toContain('<b>"hola"');
  });

  it('clientes y preguntas listan los ítems con orden, ocultar, borrar y el alta con token', async () => {
    const c = await render(SectionPage as never, '/admin/textos/clientes', { seccion: 'clientes' });
    expect(c.html).toContain('Mensajes de clientes');
    expect(c.html).toMatch(/name="form_token" value="[A-Za-z0-9_-]{22,}"/);
    expect(c.html).toContain('De muestra');
    expect(c.html).toContain('Agregar un mensaje');
    const f = await render(SectionPage as never, '/admin/textos/preguntas', { seccion: 'preguntas' });
    expect(f.html).toContain('Preguntas y respuestas');
    expect(f.html).toContain('[Editar]');
    expect(f.html).toContain('Falta revisar');
    for (const a of ['subir', 'bajar', 'ocultar', 'borrar']) expect(f.html).toContain(`value="${a}"`);
  });

  it('las listas (clientes y preguntas) no traen textos de ayuda, pero sí etiquetas, contador de letras y errores asociados', async () => {
    for (const [id, who] of [['clientes', 'mensaje'], ['preguntas', 'pregunta']] as const) {
      const { html } = await render(SectionPage as never, `/admin/textos/${id}`, { seccion: id });
      const text = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      for (const w of ['Escribí solo texto', 'Hasta ', 'Si te arrepentiste', 'Las respuestas marcadas con', 'Esta lista tiene cambios', 'Si te arrepentís, avisale']) expect(text, `${id}: ${w}`).not.toContain(w);
      expect(html, id).toMatch(/<p class="adm-hint" id="c-f-nuevo-\w+">(Te quedan|Llegaste)/); // contador
      expect(html, id).toMatch(/aria-describedby="c-f-nuevo-\w+"[^>]*data-count="c-f-nuevo-\w+"/);
      expect(text, id).toContain(`¿Seguro que querés borrar ${who === 'mensaje' ? 'este mensaje' : 'esta pregunta'}?`); // la confirmación destructiva queda, corta
    }
    // una validación sigue asociada al campo (alta con texto vacío)
    const bad = await post(itemsEndpoint, '/api/admin/textos/items', { lista: 'clients', accion: 'agregar', form_token: randomBytes(18).toString('base64url'), quote: '', name: 'Ana', detail: 'x' });
    const c = await AstroContainer.create({ astroConfig: { site: ORIGIN } as never });
    const html = await (await c.renderToResponse(SectionPage as never, { request: new Request(`${ORIGIN}/admin/textos/clientes`, { headers: { cookie: `__Host-flash=${bad.jar.sets[0]!.value}` } }), locals: { user }, params: { seccion: 'clientes' } })).text();
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/aria-invalid="true"[^>]*aria-describedby="c-f-nuevo-quote e-f-nuevo-quote"/);
  });

  it('el índice lista las secciones y marca las que tienen cambios', async () => {
    await saveText(t.db, A, 'contact.heading', 'Charlemos');
    const { html } = await render(TextosIndex as never, '/admin/textos', {});
    for (const s of ['Portada', 'Qué hacemos', 'Cómo encargar', 'Preguntas frecuentes', 'Contacto']) expect(html).toContain(s);
    expect(html).toContain('Hay cambios que todavía no se ven');
  });
});
