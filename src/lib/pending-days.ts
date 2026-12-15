// "Tenés cambios sin publicar desde hace N días": usa lo que el panel ya guarda (site_state.last_change_at y el aviso de pendientes),
// sin lógica de publicación nueva. Solo lectura.
import type { Db } from './db';

/** Cuánto tiene que pasar para recordarlo en el inicio: más de 1 día. */
export const REMIND_AFTER_HOURS = 24;

/**
 * Días enteros (mínimo 1) desde el último cambio guardado, si hay cambios sin publicar desde hace más de un día; si no, null.
 * Se mide con la hora de la base (`now()`), así no depende del reloj del servidor web.
 */
export async function pendingDays(db: Db): Promise<number | null> {
  const rows = await db.query<{ hours: number | string | null }>(
    `SELECT floor(extract(epoch FROM (now() - last_change_at)) / 3600)::int AS hours
       FROM site_state
      WHERE id = 1 AND last_change_at IS NOT NULL AND (dirty OR EXISTS (SELECT 1 FROM site_texts WHERE has_draft))`,
  );
  const hours = rows[0]?.hours;
  if (hours === undefined || hours === null) return null;
  const h = Number(hours);
  return h > REMIND_AFTER_HOURS ? Math.max(1, Math.floor(h / 24)) : null;
}

/** "desde hace 3 días": lo que acompaña a la línea de estado del Inicio. */
export const pendingSinceText = (days: number): string => `desde hace ${days} ${days === 1 ? 'día' : 'días'}`;

export const pendingDaysText = (days: number): string => `Tenés cambios sin publicar ${pendingSinceText(days)}`;
