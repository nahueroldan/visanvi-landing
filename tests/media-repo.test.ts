import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MediaCreateInput } from '../src/lib/media-form';
import { createMedia, deleteMedia, getMedia, listMedia, mediaUrlsInUse, newMediaId, restoreMedia, setMediaStatus, updateMedia } from '../src/lib/media-repo';
import { createTestDb } from './helpers/pglite';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec(`TRUNCATE media, audit_log, form_tokens; UPDATE site_state SET dirty = false, last_change_at = NULL`); });

const ACTOR = 'ana@example.com';
let n = 0;
const image = (o: Partial<MediaCreateInput> = {}): MediaCreateInput => {
  n++;
  return { type: 'image', category: 'macetas', caption: 'Maceta terracota', alt_es: 'Maceta de terracota pintada a mano', sort_order: 0, status: 'draft', src: `https://s.example/media/img/a${n}.webp`, thumb_src: `https://s.example/media/thumb/a${n}.webp`, poster: null, width: 1600, height: 1200, ...o };
};
const video = (o: Partial<MediaCreateInput> = {}): MediaCreateInput => {
  n++;
  return { type: 'video', category: 'taller', caption: null, alt_es: 'Taller de macetas en cámara rápida', sort_order: 5, status: 'draft', src: `https://s.example/media/video/v${n}.mp4`, thumb_src: null, poster: `https://s.example/media/poster/v${n}.webp`, width: 1280, height: 720, ...o };
};
const dirty = async () => (await t.db.query<{ dirty: boolean }>('SELECT dirty FROM site_state'))[0]!.dirty;
const actions = async () => (await t.db.query<{ action: string; actor: string; entity: string }>('SELECT action, actor, entity FROM audit_log ORDER BY id'));

describe('media-repo', () => {
  it('crear: guarda la fila, audita y marca dirty en la misma sentencia', async () => {
    const id = await createMedia(t.db, ACTOR, image());
    expect(id).toMatch(/^maceta-terracota-[0-9a-f]{6}$/);
    const m = await getMedia(t.db, id!);
    expect(m).toMatchObject({ id, type: 'image', category: 'macetas', caption: 'Maceta terracota', status: 'draft', sort_order: 0, width: 1600, height: 1200, poster: null, deleted_on: null });
    expect(await actions()).toEqual([{ action: 'media_create', actor: ACTOR, entity: 'media' }]);
    expect(await dirty()).toBe(true);
  });

  it('crear un video exige poster (esquema y base) y guarda sort_order', async () => {
    const id = await createMedia(t.db, ACTOR, video({ sort_order: 7, status: 'published' }));
    expect(await getMedia(t.db, id!)).toMatchObject({ type: 'video', sort_order: 7, status: 'published', thumb_src: null });
    await expect(createMedia(t.db, ACTOR, video({ poster: null }))).rejects.toThrow();
    await expect(createMedia(t.db, ACTOR, image({ thumb_src: null }))).rejects.toThrow();
  });

  it('crear con datos inválidos no escribe nada (alt corto, http, categoría)', async () => {
    await expect(createMedia(t.db, ACTOR, image({ alt_es: 'abc' }))).rejects.toThrow();
    await expect(createMedia(t.db, ACTOR, image({ src: 'http://s.example/x.webp' }))).rejects.toThrow();
    await expect(createMedia(t.db, ACTOR, image({ category: 'otra' as never }))).rejects.toThrow();
    expect(await t.db.query('SELECT 1 FROM media')).toEqual([]);
    expect(await t.db.query('SELECT 1 FROM audit_log')).toEqual([]);
    expect(await dirty()).toBe(false);
  });

  it('token de un solo uso: el segundo envío no crea nada y no audita', async () => {
    const first = await createMedia(t.db, ACTOR, image(), 'token-de-prueba-0123456789');
    const second = await createMedia(t.db, ACTOR, image(), 'token-de-prueba-0123456789');
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect((await t.db.query('SELECT 1 FROM media')).length).toBe(1);
    expect((await actions()).length).toBe(1);
  });

  it('una URL no puede estar en dos filas (índice único) y la creación falla entera', async () => {
    const a = image();
    await createMedia(t.db, ACTOR, a);
    await expect(createMedia(t.db, ACTOR, image({ src: a.src }))).rejects.toMatchObject({ code: '23505' });
    await expect(createMedia(t.db, ACTOR, image({ thumb_src: a.thumb_src }))).rejects.toMatchObject({ code: '23505' });
    expect((await t.db.query('SELECT 1 FROM media')).length).toBe(1);
    expect((await actions()).length).toBe(1);
  });

  it('mediaUrlsInUse devuelve las URLs usadas como archivo, miniatura o portada', async () => {
    const a = image();
    const v = video();
    await createMedia(t.db, ACTOR, a);
    await createMedia(t.db, ACTOR, v);
    const free = 'https://s.example/media/img/libre.webp';
    expect((await mediaUrlsInUse(t.db, [a.src, a.thumb_src!, v.poster!, free])).sort()).toEqual([a.src, a.thumb_src, v.poster].sort());
    expect(await mediaUrlsInUse(t.db, [])).toEqual([]);
  });

  it('editar metadatos: audita, marca dirty y no toca la papelera', async () => {
    const id = (await createMedia(t.db, ACTOR, image()))!;
    await t.pg.exec('UPDATE site_state SET dirty = false');
    expect(await updateMedia(t.db, ACTOR, id, { caption: null, alt_es: 'Otra descripción válida', category: 'kokedamas', sort_order: 3, status: 'published' })).toBe(true);
    expect(await getMedia(t.db, id)).toMatchObject({ caption: null, alt_es: 'Otra descripción válida', category: 'kokedamas', sort_order: 3, status: 'published' });
    expect(await dirty()).toBe(true);
    await deleteMedia(t.db, ACTOR, id);
    expect(await updateMedia(t.db, ACTOR, id, { caption: null, alt_es: 'No debería guardarse', category: 'taller', sort_order: 0, status: 'draft' })).toBe(false);
    await expect(updateMedia(t.db, ACTOR, id, { caption: null, alt_es: 'ab', category: 'taller', sort_order: 0, status: 'draft' })).rejects.toThrow();
  });

  it('cambiar estado: solo draft o published', async () => {
    const id = (await createMedia(t.db, ACTOR, image()))!;
    expect(await setMediaStatus(t.db, ACTOR, id, 'published')).toBe(true);
    expect((await getMedia(t.db, id))!.status).toBe('published');
    await expect(setMediaStatus(t.db, ACTOR, id, 'deleted' as never)).rejects.toThrow('estado inválido');
    expect(await setMediaStatus(t.db, ACTOR, 'no-existe', 'draft')).toBe(false);
  });

  it('borrar y restaurar: soft delete, vuelve como borrador, todo auditado', async () => {
    const id = (await createMedia(t.db, ACTOR, image({ status: 'published' })))!;
    expect(await deleteMedia(t.db, ACTOR, id)).toBe(true);
    expect(await deleteMedia(t.db, ACTOR, id)).toBe(false);
    expect(await setMediaStatus(t.db, ACTOR, id, 'draft')).toBe(false);
    expect((await listMedia(t.db, 'active')).length).toBe(0);
    const [trashed] = await listMedia(t.db, 'trash');
    expect(trashed).toMatchObject({ id, status: 'deleted' });
    expect(trashed!.deleted_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await restoreMedia(t.db, ACTOR, id)).toBe(true);
    expect(await restoreMedia(t.db, ACTOR, id)).toBe(false);
    expect(await getMedia(t.db, id)).toMatchObject({ status: 'draft', deleted_on: null });
    expect((await actions()).map((a) => a.action)).toEqual(['media_create', 'media_delete', 'media_restore']);
  });

  it('sin fila no hay auditoría ni dirty', async () => {
    expect(await deleteMedia(t.db, ACTOR, 'x')).toBe(false);
    expect(await restoreMedia(t.db, ACTOR, 'x')).toBe(false);
    expect(await updateMedia(t.db, ACTOR, 'x', { caption: null, alt_es: 'Descripción válida', category: 'taller', sort_order: 0, status: 'draft' })).toBe(false);
    expect(await actions()).toEqual([]);
    expect(await dirty()).toBe(false);
  });

  it('listar: activos por orden y luego id; la papelera aparte', async () => {
    const b = (await createMedia(t.db, ACTOR, image({ sort_order: 2, caption: 'Segundo' })))!;
    const a = (await createMedia(t.db, ACTOR, image({ sort_order: 1, caption: 'Primero' })))!;
    const c = (await createMedia(t.db, ACTOR, image({ sort_order: 3, caption: 'Tercero' })))!;
    await deleteMedia(t.db, ACTOR, c);
    expect((await listMedia(t.db, 'active')).map((m) => m.id)).toEqual([a, b]);
    expect((await listMedia(t.db, 'trash')).map((m) => m.id)).toEqual([c]);
    expect(await getMedia(t.db, 'no-existe')).toBeNull();
  });

  it('newMediaId: slug legible con sufijo aleatorio y solo caracteres válidos', () => {
    expect(newMediaId('Kokedama Navideña, ¡linda!')).toMatch(/^kokedama-navidena-linda-[0-9a-f]{6}$/);
    expect(newMediaId('***')).toMatch(/^media-[0-9a-f]{6}$/);
    expect(newMediaId('x'.repeat(300))).toMatch(/^[a-z0-9-]{1,80}$/);
  });
});
