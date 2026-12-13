import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { blobUrl, fakeStore, webpBytes } from './helpers/media';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown, store: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));
vi.mock('../src/lib/blob-store', async (orig) => ({ ...(await orig<typeof import('../src/lib/blob-store')>()), createBlobStore: () => h.store }));

import { GET as cron } from '../src/pages/api/cron/daily';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });

const old = new Date(Date.now() - 30 * 24 * 3600 * 1000);
const IMG = { contentType: 'image/webp', bytes: webpBytes(), uploadedAt: old };
let fs: ReturnType<typeof fakeStore>;

beforeEach(async () => {
  await t.pg.exec('TRUNCATE media, audit_log, rate_limits, sessions, form_tokens, events; UPDATE site_state SET dirty = false, last_publish_at = NULL');
  await t.db.query(`INSERT INTO media (id, type, category, src, thumb_src, alt_es, status) VALUES ('viva', 'image', 'macetas', $1, $2, 'Alt válido', 'published')`, [blobUrl('media/img/viva.webp'), blobUrl('media/thumb/viva.webp')]);
  fs = fakeStore({ 'media/img/viva.webp': IMG, 'media/thumb/viva.webp': IMG, 'media/img/h1.webp': IMG, 'media/img/h2.webp': IMG }, 50);
  h.store = fs.store;
  vi.unstubAllEnvs();
  vi.stubEnv('CRON_SECRET', 's3cret-value-0123456789');
  vi.stubEnv('VERCEL_ENV', '');
  vi.stubEnv('BLOB_PURGE_ORPHANS', '');
});
const run = () => cron({ request: new Request('https://visanvi.example/api/cron/daily', { headers: { authorization: 'Bearer s3cret-value-0123456789' } }) } as never);

describe('cron: interruptor de la purga de huérfanos', () => {
  it('fuera de producción y sin BLOB_PURGE_ORPHANS no borra huérfanos', async () => {
    const res = await run();
    expect((await res.json()).purged).toMatchObject({ orphan_blobs: 0 });
    expect(fs.map.size).toBe(4);
  });
  it('con VERCEL_ENV=production borra los huérfanos viejos', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await (await run()).json()).purged).toMatchObject({ orphan_blobs: 2 });
    expect(fs.map.size).toBe(2);
  });
  it('con BLOB_PURGE_ORPHANS=1 también; con otro valor no', async () => {
    vi.stubEnv('BLOB_PURGE_ORPHANS', 'true');
    await run();
    expect(fs.map.size).toBe(4);
    vi.stubEnv('BLOB_PURGE_ORPHANS', '1');
    await run();
    expect(fs.map.size).toBe(2);
  });
});
