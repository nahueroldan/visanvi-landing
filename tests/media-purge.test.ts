import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ORPHAN_MAX_PER_RUN, ORPHAN_MIN_AGE_HOURS, purgeAll, purgeDeletedMedia, purgeOrphanBlobs } from '../src/lib/purge';
import { blobUrl, fakeStore, mp4Bytes, webpBytes } from './helpers/media';
import { createTestDb } from './helpers/pglite';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => { await t.pg.exec('TRUNCATE media, audit_log, rate_limits, sessions, form_tokens, events'); });

const now = new Date('2026-12-13T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const H = 3600 * 1000;
const D = 24 * H;
const IMG = { contentType: 'image/webp', bytes: webpBytes() };

/** Inserta una fila de media (con sus archivos en el store falso) en el estado y antigüedad dados. */
async function row(id: string, o: { status?: string; deletedAgo?: number; video?: boolean } = {}) {
  const status = o.status ?? 'published';
  const deleted = o.deletedAgo === undefined ? null : ago(o.deletedAgo).toISOString();
  if (o.video) {
    await t.db.query(`INSERT INTO media (id, type, category, src, poster, alt_es, status, deleted_at) VALUES ($1, 'video', 'taller', $2, $3, 'Alt válido', $4, $5)`, [id, blobUrl(`media/video/${id}.mp4`), blobUrl(`media/poster/${id}.webp`), status, deleted]);
  } else {
    await t.db.query(`INSERT INTO media (id, type, category, src, thumb_src, alt_es, status, deleted_at) VALUES ($1, 'image', 'macetas', $2, $3, 'Alt válido', $4, $5)`, [id, blobUrl(`media/img/${id}.webp`), blobUrl(`media/thumb/${id}.webp`), status, deleted]);
  }
}
const files = (id: string, uploadedAt: Date, video = false) =>
  video
    ? { [`media/video/${id}.mp4`]: { contentType: 'video/mp4', bytes: mp4Bytes(), uploadedAt }, [`media/poster/${id}.webp`]: { ...IMG, uploadedAt } }
    : { [`media/img/${id}.webp`]: { ...IMG, uploadedAt }, [`media/thumb/${id}.webp`]: { ...IMG, uploadedAt } };
const ids = async () => (await t.db.query<{ id: string }>('SELECT id FROM media ORDER BY id')).map((r) => r.id);

describe('purgeDeletedMedia: borrados hace más de 30 días', () => {
  it('borra la fila y sus blobs (foto: archivo y miniatura; video: archivo y portada)', async () => {
    await row('vieja', { status: 'deleted', deletedAgo: 31 * D });
    await row('vid', { status: 'deleted', deletedAgo: 40 * D, video: true });
    const f = fakeStore({ ...files('vieja', ago(60 * D)), ...files('vid', ago(60 * D), true) });
    expect(await purgeDeletedMedia(t.db, f.store, now)).toEqual({ media: 2, errors: 0 });
    expect(await ids()).toEqual([]);
    expect([...f.calls.del].sort()).toEqual([
      blobUrl('media/img/vieja.webp'), blobUrl('media/poster/vid.webp'), blobUrl('media/thumb/vieja.webp'), blobUrl('media/video/vid.mp4'),
    ]);
    expect(f.map.size).toBe(0);
  });

  it('no toca lo borrado hace menos de 30 días, ni borradores, ni publicados (con sus blobs)', async () => {
    await row('reciente', { status: 'deleted', deletedAgo: 29 * D });
    await row('borrador', { status: 'draft' });
    await row('publicada', { status: 'published' });
    const f = fakeStore({ ...files('reciente', ago(60 * D)), ...files('borrador', ago(60 * D)), ...files('publicada', ago(60 * D)) });
    expect(await purgeDeletedMedia(t.db, f.store, now)).toEqual({ media: 0, errors: 0 });
    expect(await ids()).toEqual(['borrador', 'publicada', 'reciente']);
    expect(f.calls.del).toEqual([]);
    expect(f.map.size).toBe(6);
  });

  it('sin store (sin token) no borra ninguna fila: los archivos quedarían huérfanos', async () => {
    await row('vieja', { status: 'deleted', deletedAgo: 31 * D });
    expect(await purgeDeletedMedia(t.db, null, now)).toEqual({ media: 0, errors: 0 });
    expect(await ids()).toEqual(['vieja']);
  });

  it('solo borra URLs de nuestro store con la forma esperada, aunque la fila apunte a otro lado', async () => {
    await t.db.query(`INSERT INTO media (id, type, category, src, thumb_src, alt_es, status, deleted_at) VALUES ('rara', 'image', 'macetas', 'https://otro.example/media/img/x.webp', $1, 'Alt válido', 'deleted', $2)`, [blobUrl('media/otra-cosa/x.webp'), ago(40 * D).toISOString()]);
    const f = fakeStore();
    expect(await purgeDeletedMedia(t.db, f.store, now)).toEqual({ media: 1, errors: 0 });
    expect(f.calls.del).toEqual([]);
  });
});

const ON = { enabled: true };
const orphanDel = async (f: ReturnType<typeof fakeStore>) => (await purgeOrphanBlobs(t.db, f.store, now, ON)).deleted;

describe('purgeOrphanBlobs: huérfanos de más de 7 días', () => {
  it('la antigüedad mínima es de 7 días', () => { expect(ORPHAN_MIN_AGE_HOURS).toBe(168); });

  it('borra los que ninguna fila referencia y tienen más de 7 días, sin tocar referenciados ni recientes', async () => {
    await row('usada', { status: 'published' });
    await row('borradorsito', { status: 'draft' });
    await row('enpapelera', { status: 'deleted', deletedAgo: 2 * D });
    const f = fakeStore({
      ...files('usada', ago(30 * D)), ...files('borradorsito', ago(30 * D)), ...files('enpapelera', ago(30 * D)),
      'media/img/huerfano-viejo.webp': { ...IMG, uploadedAt: ago(8 * D) },
      'media/thumb/huerfano-viejo.webp': { ...IMG, uploadedAt: ago(20 * D) },
      'media/img/reciente.webp': { ...IMG, uploadedAt: ago(6 * D) },
      'media/img/de-ayer.webp': { ...IMG, uploadedAt: ago(30 * H) },
      'media/video/recien-subido.mp4': { contentType: 'video/mp4', bytes: mp4Bytes(), uploadedAt: ago(5 * 60 * 1000) },
    });
    // 11 listados, 2 huérfanos (18 %)
    expect(await orphanDel(f)).toBe(2);
    expect([...f.calls.del].sort()).toEqual([blobUrl('media/img/huerfano-viejo.webp'), blobUrl('media/thumb/huerfano-viejo.webp')]);
    expect(f.map.size).toBe(9);
    expect(await ids()).toEqual(['borradorsito', 'enpapelera', 'usada']);
  });

  it('un blob referenciado por la miniatura o la portada tampoco es huérfano, aunque sea viejo', async () => {
    await row('vid', { status: 'published', video: true });
    const f = fakeStore(files('vid', ago(90 * D), true));
    expect(await orphanDel(f)).toBe(0);
    expect(f.calls.del).toEqual([]);
  });

  it('solo mira media/: nada fuera de ese prefijo ni con otra forma', async () => {
    await row('usada');
    const f = fakeStore({
      ...files('usada', ago(90 * D)),
      'otra-cosa/x.webp': { ...IMG, uploadedAt: ago(90 * D) },
      'media/img/raro.php': { ...IMG, uploadedAt: ago(90 * D) },
      'media/img/ok.webp': { ...IMG, uploadedAt: ago(90 * D) },
    });
    // Se listan 3 bajo media/ de los 4 más 'raro.php'; solo ok.webp es huérfano válido
    expect(await orphanDel(f)).toBe(1);
    expect(f.calls.del).toEqual([blobUrl('media/img/ok.webp')]);
    expect(f.has('otra-cosa/x.webp')).toBe(true);
    expect(f.has('media/img/raro.php')).toBe(true);
  });

  it('recorre varias páginas y acota el borrado por corrida (el resto, al día siguiente)', async () => {
    await t.db.query(`INSERT INTO media (id, type, category, src, alt_es, status) SELECT 'r' || i, 'image', 'macetas', 'https://${blobUrl('media/img/r').slice(8)}' || i || '.webp', 'Alt válido', 'published' FROM generate_series(1, 400) i`);
    const many: Record<string, { contentType: string; bytes: Uint8Array; uploadedAt: Date }> = {};
    for (let i = 1; i <= 400; i++) many[`media/img/r${i}.webp`] = { ...IMG, uploadedAt: ago(30 * D) };
    for (let i = 0; i < ORPHAN_MAX_PER_RUN + 30; i++) many[`media/img/o${String(i).padStart(3, '0')}.webp`] = { ...IMG, uploadedAt: ago(30 * D) };
    const f = fakeStore(many, 50);
    expect(await orphanDel(f)).toBe(ORPHAN_MAX_PER_RUN);
    expect(f.map.size).toBe(400 + 30);
    expect(f.calls.list).toBeGreaterThan(1);
    expect(await orphanDel(f)).toBe(30);
  });

  it('guarda (a): sin habilitar (fuera de producción y sin BLOB_PURGE_ORPHANS) no borra ni lista nada', async () => {
    await row('usada');
    const f = fakeStore({ ...files('usada', ago(90 * D)), 'media/img/h.webp': { ...IMG, uploadedAt: ago(90 * D) } });
    expect(await purgeOrphanBlobs(t.db, f.store, now)).toMatchObject({ deleted: 0, skipped: 'disabled' });
    expect(await purgeOrphanBlobs(t.db, f.store, now, { enabled: false })).toMatchObject({ deleted: 0, skipped: 'disabled' });
    expect(f.calls.list).toBe(0);
    expect(f.calls.del).toEqual([]);
  });

  it('guarda (b): con la tabla media vacía no borra nada, aunque el store tenga archivos viejos', async () => {
    const f = fakeStore({ 'media/img/a.webp': { ...IMG, uploadedAt: ago(90 * D) }, 'media/img/b.webp': { ...IMG, uploadedAt: ago(90 * D) } });
    expect(await purgeOrphanBlobs(t.db, f.store, now, ON)).toMatchObject({ deleted: 0, skipped: 'empty_media' });
    expect(f.calls.del).toEqual([]);
    expect(f.map.size).toBe(2);
  });

  it('guarda (c): si los huérfanos pasan del 50 % de lo listado no borra nada', async () => {
    await row('usada');
    const f = fakeStore({
      ...files('usada', ago(90 * D)), // 2 referenciados
      'media/img/h1.webp': { ...IMG, uploadedAt: ago(90 * D) }, 'media/img/h2.webp': { ...IMG, uploadedAt: ago(90 * D) }, 'media/img/h3.webp': { ...IMG, uploadedAt: ago(90 * D) },
    });
    expect(await purgeOrphanBlobs(t.db, f.store, now, ON)).toMatchObject({ deleted: 0, skipped: 'too_many', orphans: 3, listed: 5 });
    expect(f.map.size).toBe(5);
    // Justo en el 50 % sí se borra
    f.map.delete(blobUrl('media/img/h3.webp'));
    expect(await purgeOrphanBlobs(t.db, f.store, now, ON)).toMatchObject({ deleted: 2 });
  });

  it('sin store no hace nada; con el store caído propaga el error', async () => {
    expect(await purgeOrphanBlobs(t.db, null, now, ON)).toMatchObject({ deleted: 0 });
    await row('usada');
    const f = fakeStore();
    f.store.list = async () => { throw new Error('caído'); };
    await expect(purgeOrphanBlobs(t.db, f.store, now, ON)).rejects.toThrow('caído');
  });
});

describe('purgeAll con store', () => {
  it('suma media y huérfanos al resumen (con la guarda habilitada)', async () => {
    await row('vieja', { status: 'deleted', deletedAgo: 31 * D });
    for (const id of ['viva', 'viva2', 'viva3']) await row(id, { status: 'published' });
    await t.db.query(`INSERT INTO events (id, type, title, date, start_time, place, status, deleted_at) VALUES ('ev', 'taller', 'T', '2026-12-19', '18:30', 'P', 'deleted', $1)`, [ago(31 * D).toISOString()]);
    const mk = () => fakeStore({ ...files('vieja', ago(60 * D)), ...files('viva', ago(60 * D)), ...files('viva2', ago(60 * D)), ...files('viva3', ago(60 * D)), 'media/img/h1.webp': { ...IMG, uploadedAt: ago(30 * D) }, 'media/img/h2.webp': { ...IMG, uploadedAt: ago(30 * D) } });
    // Sin habilitar: los huérfanos no se tocan
    const off = mk();
    expect(await purgeAll(t.db, now, { store: off.store })).toMatchObject({ events: 1, media: 1, orphan_blobs: 0, blob_errors: 0 });
    await row('vieja', { status: 'deleted', deletedAgo: 31 * D });
    const on = mk();
    expect(await purgeAll(t.db, now, { store: on.store, orphans: true })).toMatchObject({ media: 1, orphan_blobs: 2, blob_errors: 0 });
  });

  it('guarda (c): audita el motivo y NO suma a blob_errors (no es un fallo), sin borrar huérfanos', async () => {
    await row('viva');
    const f = fakeStore({ ...files('viva', ago(60 * D)), 'media/img/h1.webp': { ...IMG, uploadedAt: ago(30 * D) }, 'media/img/h2.webp': { ...IMG, uploadedAt: ago(30 * D) }, 'media/img/h3.webp': { ...IMG, uploadedAt: ago(30 * D) } });
    const r = await purgeAll(t.db, now, { store: f.store, orphans: true });
    expect(r).toMatchObject({ orphan_blobs: 0, blob_errors: 0, orphans_skipped: 'too_many' });
    expect(f.map.size).toBe(5);
    const [a] = await t.db.query<{ action: string; actor: string; detail: { reason: string; orphans: number; listed: number } }>('SELECT action, actor, detail FROM audit_log');
    expect(a).toMatchObject({ action: 'purge_orphans_skipped', actor: 'cron', detail: { reason: 'too_many_orphans', orphans: 3, listed: 5 } });
  });

  it('si del() falla: las filas borradas se cuentan igual, blob_errors suma y el resto sigue', async () => {
    await row('otra', { status: 'deleted', deletedAgo: 31 * D });
    await row('viva');
    const broken = fakeStore();
    broken.store.del = async () => { throw new Error('token revocado'); };
    broken.store.list = async () => { throw new Error('token revocado'); };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await purgeAll(t.db, now, { store: broken.store, orphans: true });
    spy.mockRestore();
    expect(r.media).toBe(1);
    expect(r.blob_errors).toBe(2); // un lote de del() y el list() de huérfanos
    expect(await ids()).toEqual(['viva']);
  });

  it('sin store (por defecto) deja todo en 0 y conserva la forma del resumen', async () => {
    expect(await purgeAll(t.db, now)).toEqual({ events: 0, media: 0, orphan_blobs: 0, rate_limits: 0, sessions: 0, form_tokens: 0, audit_log: 0, blob_errors: 0 });
  });
});
