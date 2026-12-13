import type { APIRoute } from 'astro';
import { safeEqual } from '../../../lib/auth';
import { audit } from '../../../lib/audit';
import { createBlobStore } from '../../../lib/blob-store';
import { recordCronRun } from '../../../lib/cron-run';
import { getDb } from '../../../lib/db';
import { json } from '../../../lib/http';
import { publish } from '../../../lib/publish';
import { orphanPurgeEnabled, purgeAll, type PurgeResult } from '../../../lib/purge';
import { serverEnv } from '../../../lib/server-env';

export const prerender = false;

// Cron diario de Vercel (GET con `Authorization: Bearer ${CRON_SECRET}`). El middleware deja pasar esta ruta
// exacta sin sesión (ver isCronPath en guard.ts): el único control de acceso es el secreto de acá.
export const GET: APIRoute = async ({ request }) => {
  const env = serverEnv();
  if (!env.CRON_SECRET) return json(503, { error: 'not_configured' });
  // Comparación en tiempo constante (safeEqual hashea ambos lados).
  if (!safeEqual(request.headers.get('authorization') ?? '', `Bearer ${env.CRON_SECRET}`)) return json(401, { error: 'unauthorized' });
  const db = await getDb('rw', env);
  if (!db) return json(503, { error: 'not_configured' });

  // La limpieza nunca impide la reconstrucción diaria (que es lo que hace pasar los eventos vencidos a pasados).
  let purged: PurgeResult | null = null;
  try {
    // Los huérfanos solo se purgan en producción o con BLOB_PURGE_ORPHANS=1; BLOB_PURGE_ORPHANS=0 los apaga (ver orphanPurgeEnabled).
    purged = await purgeAll(db, new Date(), { store: createBlobStore(env), orphans: orphanPurgeEnabled(env) });
    if (purged.events > 0) await audit(db, { actor: 'cron', action: 'purge', entity: 'event', detail: { events: purged.events } });
    if (purged.media > 0 || purged.orphan_blobs > 0) await audit(db, { actor: 'cron', action: 'purge', entity: 'media', detail: { media: purged.media, orphan_blobs: purged.orphan_blobs } });
  } catch {
    purged = null;
  }
  const result = await publish(db, { hookUrl: env.DEPLOY_HOOK_URL, actor: 'cron', onlyIfDirty: false });
  // Resumen de la corrida para /admin. Si no se puede guardar, el cron igual cumplió: solo queda en los logs.
  try {
    await recordCronRun(db, { purged, purge_ok: purged !== null, publish: result.status });
  } catch (e) {
    console.error(`[cron] no se pudo guardar el resumen: ${e instanceof Error ? e.name : 'error'}`);
  }
  return json(result.status === 'hook_failed' ? 502 : 200, { purged, purge_ok: purged !== null, publish: result.status });
};
