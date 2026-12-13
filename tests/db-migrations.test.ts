import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate.mjs';
import { createTestDb } from './helpers/pglite';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.pg.close(); });

const ev = (id: string, status: string) =>
  t.db.query(`INSERT INTO events (id, type, title, date, start_time, place, status) VALUES ($1, 'taller', 'T', '2026-12-19', '18:30', 'P', $2)`, [id, status]);
const md = (id: string, status: string) =>
  t.db.query(`INSERT INTO media (id, type, category, src, alt_es, status) VALUES ($1, 'image', 'macetas', 'https://b.example/a.webp', 'Maceta pintada', $2)`, [id, status]);

describe('migraciones', () => {
  it('001_init y 002_form_tokens corren completas y crean todas las tablas y vistas', async () => {
    expect(t.applied).toEqual(['001_init.sql', '002_form_tokens.sql']);
    const names = (await t.db.query<{ n: string }>(`SELECT table_name AS n FROM information_schema.tables WHERE table_schema = 'public'`)).map((r) => r.n);
    for (const n of ['events', 'media', 'sessions', 'rate_limits', 'site_state', 'audit_log', 'v_public_events', 'v_public_media', 'schema_migrations', 'form_tokens']) {
      expect(names).toContain(n);
    }
    expect(await t.db.query('SELECT version FROM schema_migrations')).toEqual([{ version: '001_init.sql' }, { version: '002_form_tokens.sql' }]);
    expect(await t.db.query('SELECT dirty FROM site_state')).toEqual([{ dirty: false }]);
  });

  it('volver a correrlas no aplica nada', async () => {
    const again = await migrate({ exec: (sql) => t.pg.exec(sql), query: (sql, p) => t.pg.query(sql, p) });
    expect(again).toEqual([]);
  });

  it('las vistas públicas excluyen draft y deleted', async () => {
    await ev('e-draft', 'draft'); await ev('e-pub', 'published'); await ev('e-del', 'deleted');
    await md('m-draft', 'draft'); await md('m-pub', 'published'); await md('m-del', 'deleted');
    expect((await t.db.query('SELECT id FROM v_public_events')).map((r) => r.id)).toEqual(['e-pub']);
    expect((await t.db.query('SELECT id FROM v_public_media')).map((r) => r.id)).toEqual(['m-pub']);
  });

  it('las vistas devuelven fecha y hora como texto YYYY-MM-DD y HH:mm', async () => {
    expect(await t.db.query('SELECT date, start_time, end_time FROM v_public_events')).toEqual([{ date: '2026-12-19', start_time: '18:30', end_time: null }]);
  });

  it('las restricciones de la base rechazan alt corto, http y video sin poster', async () => {
    await expect(t.db.query(`INSERT INTO media (id, type, category, src, alt_es) VALUES ('x1', 'image', 'macetas', 'https://b.example/a', 'abc')`)).rejects.toThrow();
    await expect(t.db.query(`INSERT INTO media (id, type, category, src, alt_es) VALUES ('x2', 'image', 'macetas', 'http://b.example/a', 'Alt válido')`)).rejects.toThrow();
    await expect(t.db.query(`INSERT INTO media (id, type, category, src, alt_es) VALUES ('x3', 'video', 'macetas', 'https://b.example/a', 'Alt válido')`)).rejects.toThrow();
    await expect(ev('e-bad', 'archived')).rejects.toThrow();
  });
});
