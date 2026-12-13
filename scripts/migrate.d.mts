export interface MigrateClient {
  exec(sql: string): Promise<unknown>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}
export function migrate(client: MigrateClient, dir?: string): Promise<string[]>;
