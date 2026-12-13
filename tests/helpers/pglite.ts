import { PGlite } from '@electric-sql/pglite';
import type { Db } from '../../src/lib/db';
import { migrate } from '../../scripts/migrate.mjs';

// Base en memoria con las migraciones aplicadas. Implementa la misma interfaz `Db` que Neon.
export async function createTestDb() {
  const pg = new PGlite();
  const applied = await migrate({ exec: (sql) => pg.exec(sql), query: (sql, params) => pg.query(sql, params) });
  const db: Db = { query: async <T>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows };
  return { pg, db, applied };
}
