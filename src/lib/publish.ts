// Publicar: avisa al deploy hook de Vercel para que reconstruya el sitio con lo guardado en la base.
// El turno se reserva con UN UPDATE condicional (atómico): dos pedidos simultáneos no pueden disparar dos deploys.
import { audit } from './audit';
import type { Db } from './db';
import { defaultText } from './editable-texts';

export const PUBLISH_COOLDOWN_SECONDS = 120;
export const HOOK_TIMEOUT_MS = 8000;

export type PublishResult =
  | { status: 'published' }
  | { status: 'nothing_to_publish' }
  | { status: 'cooldown'; retryAfterSeconds: number }
  | { status: 'not_configured' }
  | { status: 'hook_failed' };

export interface PublishOptions {
  hookUrl: string | undefined;
  /** Quién publica: el email de la usuaria o `cron`. */
  actor: string;
  /** true (panel): solo si hay cambios sin publicar. false (cron): reconstruye igual, para que pasen los eventos vencidos. */
  onlyIfDirty: boolean;
  /** true (panel): los textos en borrador pasan a publicados junto con la reserva del turno. El cron nunca los promueve. */
  promoteTexts?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** El hook tiene que ser una URL https; cualquier otra cosa cuenta como "no configurado". */
export function validHookUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** Hay algo para publicar: cambios guardados (`dirty`) o textos en borrador. El cron limpia `dirty` pero nunca promueve textos. */
const PENDING = `(dirty OR EXISTS (SELECT 1 FROM site_texts WHERE has_draft))`;

export interface SiteState { dirty: boolean; lastPublish: string | null; lastChange: string | null }

/** Estado para el banner del panel. Las fechas ya vienen en hora de Argentina (`DD/MM/YYYY HH:MM`). */
export async function getSiteState(db: Db): Promise<SiteState> {
  const fmt = (col: string) => `to_char(${col} AT TIME ZONE 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY HH24:MI')`;
  const rows = await db.query<{ dirty: boolean; last_publish: string | null; last_change: string | null }>(
    `SELECT ${PENDING} AS dirty, ${fmt('last_publish_at')} AS last_publish, ${fmt('last_change_at')} AS last_change FROM site_state WHERE id = 1`,
  );
  const r = rows[0];
  return { dirty: r?.dirty ?? false, lastPublish: r?.last_publish ?? null, lastChange: r?.last_change ?? null };
}

export async function publish(db: Db, o: PublishOptions): Promise<PublishResult> {
  const hook = validHookUrl(o.hookUrl);
  // Sin hook no se reserva nada: `dirty` y el cooldown quedan como estaban.
  if (!hook) return { status: 'not_configured' };

  // 1) Reservar el turno. Solo una sentencia puede ganar: la segunda ve el last_publish_at recién escrito.
  //    Los timestamps viajan como texto para no perder microsegundos al volver a compararlos.
  //    En la MISMA sentencia (si ganó el turno) los textos en borrador pasan a publicados: el build que dispara el hook ya los ve.
  //    Si después el hook falla, quedan publicados y salen en el próximo build (reintento o actualización de las 3).
  const taken = await db.query<{ reserved: string; prev: string | null }>(
    `WITH old AS (SELECT last_publish_at::text AS prev FROM site_state WHERE id = 1),
          upd AS (
            UPDATE site_state SET last_publish_at = now()
            WHERE id = 1 AND ($1::boolean = false OR ${PENDING})
              AND (last_publish_at IS NULL OR last_publish_at <= now() - make_interval(secs => $2::int))
            RETURNING last_publish_at::text AS reserved
          ),
          -- Título y frase destacada: se promueven solo si el par efectivo es coherente (la frase está dentro del título,
          -- sin distinguir U+00A0 de un espacio). Si no, los dos siguen en borrador. El chequeo va en esta misma sentencia.
          pair AS (
            SELECT COALESCE((SELECT CASE WHEN has_draft THEN draft #>> '{}' ELSE published #>> '{}' END FROM site_texts WHERE key = 'hero.title'), $5::text) AS t,
                   COALESCE((SELECT CASE WHEN has_draft THEN draft #>> '{}' ELSE published #>> '{}' END FROM site_texts WHERE key = 'hero.highlight'), $6::text) AS h
          ),
          promo AS (
            UPDATE site_texts SET published = draft, draft = NULL, has_draft = false, rev = rev + 1, updated_at = now(), updated_by = $3
            WHERE $4::boolean AND has_draft AND EXISTS (SELECT 1 FROM upd)
              AND (key NOT IN ('hero.title', 'hero.highlight')
                   OR (SELECT position(replace(h, chr(160), ' ') IN replace(t, chr(160), ' ')) > 0 FROM pair))
            RETURNING key
          ),
          a AS (
            INSERT INTO audit_log (actor, action, entity, detail)
            SELECT $3, 'texts_publish', 'site_text', jsonb_build_object('keys', jsonb_agg(key)) FROM promo HAVING count(*) > 0
          )
     SELECT upd.reserved, (SELECT prev FROM old) AS prev FROM upd`,
    [o.onlyIfDirty, PUBLISH_COOLDOWN_SECONDS, o.actor, o.promoteTexts === true, defaultText('hero.title'), defaultText('hero.highlight')],
  );
  if (taken.length === 0) {
    const s = await db.query<{ dirty: boolean; retry: number }>(
      `SELECT ${PENDING} AS dirty, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (last_publish_at + make_interval(secs => $1::int) - now()))))::int AS retry
       FROM site_state WHERE id = 1`,
      [PUBLISH_COOLDOWN_SECONDS],
    );
    if (o.onlyIfDirty && !s[0]?.dirty) return { status: 'nothing_to_publish' };
    return { status: 'cooldown', retryAfterSeconds: Number(s[0]?.retry ?? PUBLISH_COOLDOWN_SECONDS) };
  }
  const { reserved, prev } = taken[0]!;

  // 2) Llamar al hook (timeout corto, sin seguir redirecciones). La URL es un secreto: no se loguea ni se audita.
  let failure: string | null = null;
  try {
    const res = await (o.fetchImpl ?? fetch)(hook, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(o.timeoutMs ?? HOOK_TIMEOUT_MS) });
    await res.body?.cancel().catch(() => {});
    if (res.status < 200 || res.status >= 300) failure = `http_${res.status}`;
  } catch (e) {
    failure = e instanceof Error ? e.name : 'error';
  }

  if (failure) {
    // Se devuelve el turno (cooldown anterior) para poder reintentar; `dirty` nunca se tocó.
    await db.query(
      `WITH r AS (UPDATE site_state SET last_publish_at = $2::timestamptz WHERE id = 1 AND last_publish_at = $1::timestamptz)
       INSERT INTO audit_log (actor, action, entity, detail) VALUES ($3, 'publish_failed', 'site', $4::jsonb)`,
      [reserved, prev, o.actor, JSON.stringify({ reason: failure })],
    );
    return { status: 'hook_failed' };
  }

  // 3) Limpiar `dirty` solo si nadie guardó cambios desde la reserva del turno (en un empate se prefiere conservarlo) y no quedan
  //    textos en borrador (el cron no los promueve: si quedan, el panel los sigue mostrando como pendientes).
  await db.query(
    `UPDATE site_state SET dirty = false
     WHERE id = 1 AND (last_change_at IS NULL OR last_change_at < $1::timestamptz) AND NOT EXISTS (SELECT 1 FROM site_texts WHERE has_draft)`,
    [reserved],
  );
  await audit(db, { actor: o.actor, action: 'publish', entity: 'site', detail: { trigger: o.onlyIfDirty ? 'panel' : 'cron' } });
  return { status: 'published' };
}
