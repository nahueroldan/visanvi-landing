// Resumen de la última corrida del cron diario, para mostrarlo en /admin. Se guarda como una fila `cron_run` de
// audit_log (sin datos personales: solo contadores y estados), así no hace falta una migración.
import { audit } from './audit';
import type { Db } from './db';
import type { PurgeResult } from './purge';

export interface CronRunDetail {
  /** null si la purga falló por completo. */
  purged: PurgeResult | null;
  purge_ok: boolean;
  /** Resultado del deploy: published, cooldown, hook_failed, not_configured... */
  publish: string;
}

export async function recordCronRun(db: Db, detail: CronRunDetail): Promise<void> {
  await audit(db, { actor: 'cron', action: 'cron_run', entity: 'cron', detail: { ...detail } });
}

export interface CronRun { at: Date; detail: CronRunDetail }

export async function getLastCronRun(db: Db): Promise<CronRun | null> {
  const rows = await db.query<{ at: Date | string; detail: CronRunDetail | null }>(
    `SELECT at, detail FROM audit_log WHERE action = 'cron_run' ORDER BY at DESC, id DESC LIMIT 1`,
  );
  const r = rows[0];
  if (!r || !r.detail) return null;
  return { at: new Date(r.at), detail: r.detail };
}

/** Pasadas estas horas sin corrida se avisa: el cron diario debería haber corrido. */
export const CRON_STALE_HOURS = 36;

const PUBLISH_TEXT: Record<string, { text: string; error: boolean }> = {
  published: { text: 'La página se actualizó.', error: false },
  nothing_to_publish: { text: 'La página se actualizó.', error: false },
  cooldown: { text: 'La página no se actualizó porque se había publicado hace menos de 2 minutos.', error: false },
  not_configured: { text: 'La página no se actualizó: falta terminar una configuración. Avisale a quien te armó la página.', error: true },
  hook_failed: { text: 'La página no se pudo actualizar: falló el aviso de publicación.', error: true },
};

const ORPHAN_SKIP_TEXT: Record<string, { text: string; error: boolean }> = {
  empty_media: { text: 'Archivos sueltos: no se borró nada porque no hay fotos ni videos cargados (es una medida de seguridad).', error: false },
  too_many: { text: 'Archivos sueltos: no se borró nada porque habría borrado más de la mitad de los archivos (es una medida de seguridad, no es un fallo). Si dura varios días, avisale a quien te armó la página.', error: false },
};

export interface CronSummary {
  /** Fecha y hora de Argentina (`DD/MM/AAAA HH:MM`). */
  when: string;
  /** Qué se borró, en frases (solo lo que no es cero). */
  purged: string[];
  /** Cosas que salieron mal o requieren atención. Vacío si todo bien. */
  problems: string[];
  /** Notas informativas (no son errores). */
  notes: string[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function formatArgentina(d: Date): string {
  const parts = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('day')}/${g('month')}/${g('year')} ${g('hour')}:${g('minute')}`;
}

/** Texto legible de una corrida (puro: se prueba sin base). `now` sirve para avisar si el cron dejó de correr. */
export function summarizeCronRun(run: CronRun, now: Date): CronSummary {
  const d = run.detail;
  const p = d.purged;
  const purged: string[] = [];
  const problems: string[] = [];
  const notes: string[] = [];
  if (p) {
    if (p.events) purged.push(plural(p.events, 'taller o feria sacado de la página hace más de 30 días', 'talleres o ferias sacados de la página hace más de 30 días'));
    if (p.media) purged.push(plural(p.media, 'foto o video sacado de la página hace más de 30 días', 'fotos o videos sacados de la página hace más de 30 días'));
    if (p.orphan_blobs) purged.push(plural(p.orphan_blobs, 'archivo suelto sin usar', 'archivos sueltos sin usar'));
    if (p.sessions) purged.push(plural(p.sessions, 'sesión vencida', 'sesiones vencidas'));
    if (p.form_tokens) purged.push(plural(p.form_tokens, 'formulario viejo sin usar', 'formularios viejos sin usar'));
    if (p.rate_limits) purged.push(plural(p.rate_limits, 'aviso de intentos viejo', 'avisos de intentos viejos'));
    if (p.audit_log) purged.push(plural(p.audit_log, 'registro de actividad de más de un año', 'registros de actividad de más de un año'));
    if (p.blob_errors) problems.push(`No se pudieron borrar ${plural(p.blob_errors, 'archivo o lote', 'archivos o lotes')} del almacenamiento. Se reintenta mañana; si sigue, avisale a quien te armó la página.`);
    if (p.orphans_skipped) (ORPHAN_SKIP_TEXT[p.orphans_skipped]?.error ? problems : notes).push(ORPHAN_SKIP_TEXT[p.orphans_skipped]!.text);
  } else {
    problems.push('La limpieza falló y no se borró nada. Avisale a quien te armó la página.');
  }
  const pub = PUBLISH_TEXT[d.publish] ?? { text: 'No pudimos saber si la página se actualizó.', error: true };
  (pub.error ? problems : notes).push(pub.text);
  if (now.getTime() - run.at.getTime() > CRON_STALE_HOURS * 3600 * 1000) problems.unshift('La limpieza automática no corre desde hace más de un día. Avisale a quien te armó la página.');
  return { when: formatArgentina(run.at), purged, problems, notes };
}
