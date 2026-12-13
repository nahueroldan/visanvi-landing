// Acceso a Postgres. Una sola interfaz (`query`) con dos implementaciones:
// Neon (runtime, por HTTP) y PGlite (tests, ver tests/helpers/pglite.ts).
// Sin variables de entorno no se abre ninguna conexión.

export interface Db {
  /** Ejecuta una consulta parametrizada ($1, $2...) y devuelve las filas. */
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

type Env = Record<string, string | undefined>;

/** Cliente Neon sobre HTTP. La librería se importa recién al crear el cliente. */
export async function createNeonDb(url: string): Promise<Db> {
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url);
  return { query: async <T>(text: string, params: unknown[] = []) => (await sql.query(text, params)) as T[] };
}

/**
 * Base según el entorno: `ro` usa DATABASE_URL_RO (rol de solo lectura, para el build);
 * `rw` usa DATABASE_URL (panel admin). Devuelve null si falta la variable.
 */
export async function getDb(kind: 'ro' | 'rw', env: Env): Promise<Db | null> {
  const url = kind === 'ro' ? env.DATABASE_URL_RO : env.DATABASE_URL;
  return url ? createNeonDb(url) : null;
}
