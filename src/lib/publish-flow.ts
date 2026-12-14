// Publicar (modal de confirmación y página `/admin/publicar`): qué cambió desde la última vez que se publicó y los textos de cada resultado.
// La publicación en sí es `publish()` (publish.ts); acá no se duplica nada de esa lógica.
import { createHash } from 'node:crypto';
import type { Db } from './db';
import { draftSections, SECTIONS } from './editable-texts';
import { loadTexts } from './texts-repo';

export interface PendingItem { title: string; what: 'nuevo' | 'cambiado' | 'sacado' }
export interface PendingChanges {
  /** Talleres y ferias tocados desde la última publicación (el último cambio de cada uno), por título. */
  events: PendingItem[];
  /** Fotos y videos tocados desde la última publicación. */
  media: PendingItem[];
  /** Cuántos más había (no se listan: la pantalla dice "y N más"). */
  more: number;
}

export const MAX_LISTED = 8;
const WHAT = { create: 'nuevo', delete: 'sacado' } as const;

/**
 * Qué talleres, ferias y fotos tocaron desde el último `publish` (el del panel o el de las 3 de la mañana: los dos reconstruyen
 * el sitio con eso). Una consulta con límite sobre `audit_log` (índice por fecha) y otra por tabla para los títulos.
 * Si el registro no alcanza (por ejemplo, ya se purgó) devuelve listas vacías: la pantalla usa el aviso genérico.
 */
export async function pendingChanges(db: Db): Promise<PendingChanges> {
  const rows = await db.query<{ entity: string; entity_id: string; action: string }>(
    `SELECT entity, entity_id, action FROM audit_log
     WHERE entity IN ('event', 'media') AND entity_id IS NOT NULL
       AND at > COALESCE((SELECT max(at) FROM audit_log WHERE action = 'publish'), '-infinity'::timestamptz)
     ORDER BY at DESC LIMIT 200`,
  );
  // El último movimiento de cada elemento manda; si fue nuevo y después se tocó, sigue siendo nuevo para quien lo ve.
  const last = new Map<string, { entity: string; id: string; what: PendingItem['what'] }>();
  const created = new Set<string>();
  for (const r of rows) {
    const k = `${r.entity}:${r.entity_id}`;
    const verb = r.action.split('_')[1] ?? '';
    if (verb === 'create') created.add(k);
    if (!last.has(k)) last.set(k, { entity: r.entity, id: r.entity_id, what: verb === 'delete' ? 'sacado' : (WHAT as Record<string, PendingItem['what']>)[verb] ?? 'cambiado' });
  }
  const all = [...last.entries()].map(([k, v]) => ({ ...v, what: v.what === 'cambiado' && created.has(k) ? ('nuevo' as const) : v.what }));
  const listed = all.slice(0, MAX_LISTED);
  const titles = async (from: 'events' | 'media', col: 'title' | 'alt_es', entity: string) => {
    const ids = listed.filter((x) => x.entity === entity).map((x) => x.id);
    if (ids.length === 0) return new Map<string, string>();
    const t = await db.query<{ id: string; t: string }>(`SELECT id, ${col} AS t FROM ${from} WHERE id = ANY($1::text[])`, [ids]);
    return new Map(t.map((x) => [x.id, x.t]));
  };
  const evTitles = await titles('events', 'title', 'event');
  const mdTitles = await titles('media', 'alt_es', 'media');
  const pick = (entity: string, names: Map<string, string>, fallback: string): PendingItem[] =>
    listed.filter((x) => x.entity === entity).map((x) => ({ title: names.get(x.id) ?? fallback, what: x.what }));
  return { events: pick('event', evTitles, 'Un taller o feria'), media: pick('media', mdTitles, 'Una foto o video'), more: all.length - listed.length };
}

export const WHAT_LABEL: Record<PendingItem['what'], string> = { nuevo: 'nuevo', cambiado: 'cambiado', sacado: 'lo sacaste de la página' };

/** Token de un solo uso de "Sí, publicar": apretar dos veces "Sí, publicar" (o recargar el envío) no publica dos veces. */
export async function claimPublishToken(db: Db, token: string): Promise<boolean> {
  const hash = createHash('sha256').update(`publish:${token}`).digest('hex');
  const r = await db.query('INSERT INTO form_tokens (token_hash) VALUES ($1) ON CONFLICT DO NOTHING RETURNING 1', [hash]);
  return r.length > 0;
}

/** Pantalla de resultado (`/admin/publicar/listo?r=`): se elige por clave, la URL nunca aporta texto. */
export interface PublishScreen { title: string; text: string; warn: boolean; ok: boolean }
export const PUBLISH_SCREENS: Record<string, PublishScreen> = {
  ok: { title: 'Listo. En unos minutos lo vas a ver en la página', text: 'La página se está actualizando. Si pasado un rato no ves los cambios, avisanos por WhatsApp.', warn: false, ok: true },
  nada: { title: 'No hay nada para publicar', text: 'Todo está al día: lo que ves en la página es lo último que guardaste.', warn: false, ok: false },
  espera: { title: 'Ya publicaste hace un momento', text: 'Esperá un par de minutos y probá de nuevo. No pasa nada, tus cambios están guardados.', warn: true, ok: false },
  sin_hook: { title: 'Todavía no se puede publicar', text: 'Falta terminar una configuración. Tus cambios están guardados, no se perdió nada. Escribinos por WhatsApp con el botón de abajo y lo resolvemos.', warn: true, ok: false },
  fallo: { title: 'No pudimos publicar ahora', text: 'Tus cambios están guardados, no se perdió nada. Probá de nuevo en unos minutos. Si sigue igual, escribinos por WhatsApp con el botón de abajo.', warn: true, ok: false },
  repetido: { title: 'Ya se estaba publicando', text: 'Apretaste dos veces el botón. No pasa nada: se publicó una sola vez. En unos minutos lo vas a ver en la página.', warn: false, ok: true },
};
export const parsePublishScreen = (v: unknown): { key: string; screen: PublishScreen } | null =>
  typeof v === 'string' && Object.hasOwn(PUBLISH_SCREENS, v) ? { key: v, screen: PUBLISH_SCREENS[v]! } : null;

export interface PendingSummary extends PendingChanges {
  /** Nombre amigable de las secciones de textos con cambios sin publicar. */
  sections: string[];
  /** Hay cambios, pero el registro no dice cuáles (talleres, ferias o fotos): se usa el aviso genérico. */
  other: boolean;
}

/** Todo lo que cambió desde la última publicación, listo para el modal y la página de publicar. */
export async function pendingSummary(db: Db): Promise<PendingSummary> {
  const sections = draftSections(await loadTexts(db).then((m) => m.values())).map((id) => SECTIONS.find((s) => s.id === id)?.title).filter((t): t is string => !!t);
  const p = await pendingChanges(db);
  return { ...p, sections, other: p.events.length + p.media.length === 0 };
}
