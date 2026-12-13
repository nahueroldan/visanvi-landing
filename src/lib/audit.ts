import type { Db } from './db';

export interface AuditEntry {
  actor: string;
  action: string;
  entity: string;
  entityId?: string;
  detail?: Record<string, unknown>;
}

/** Registra una acción en audit_log. Nunca recibe tokens ni secretos. */
export async function audit(db: Db, e: AuditEntry): Promise<void> {
  await db.query('INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES ($1, $2, $3, $4, $5::jsonb)', [
    e.actor,
    e.action,
    e.entity,
    e.entityId ?? null,
    e.detail ? JSON.stringify(e.detail) : null,
  ]);
}
