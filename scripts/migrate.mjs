// Aplica db/migrations/*.sql en orden y registra las versiones en schema_migrations.
// Uso: DATABASE_URL=... npm run db:migrate
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const DEFAULT_DIR = fileURLToPath(new URL('../db/migrations/', import.meta.url));

/**
 * @param {{ exec(sql: string): Promise<unknown>, query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }} client
 * @returns {Promise<string[]>} versiones aplicadas en esta corrida
 */
export async function migrate(client, dir = DEFAULT_DIR) {
  await client.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await client.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version));
  const files = readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const applied = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(dir, file), 'utf8');
    await client.exec('BEGIN');
    try {
      await client.exec(sql);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
      await client.exec('COMMIT');
    } catch (err) {
      await client.exec('ROLLBACK');
      throw new Error(`Migración ${file} falló: ${err instanceof Error ? err.message : err}`);
    }
    applied.push(file);
  }
  return applied;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('Falta DATABASE_URL (conexión con permisos de escritura).');
    process.exit(1);
  }
  // Pool por WebSocket: permite varias sentencias por mensaje. Node 22 trae WebSocket global.
  const { Pool, neonConfig } = await import('@neondatabase/serverless');
  neonConfig.webSocketConstructor = globalThis.WebSocket;
  const pool = new Pool({ connectionString: url });
  const conn = await pool.connect();
  try {
    const applied = await migrate({ exec: (sql) => conn.query(sql), query: (sql, params) => conn.query(sql, params) });
    console.log(applied.length ? `Migraciones aplicadas: ${applied.join(', ')}` : 'Base al día: no hay migraciones pendientes.');
  } finally {
    conn.release();
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
