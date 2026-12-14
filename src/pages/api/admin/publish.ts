import type { APIRoute } from 'astro';
import { adminPost, PUBLISH_OUTCOMES, see } from '../../../lib/admin-http';
import { json } from '../../../lib/http';
import { publish } from '../../../lib/publish';
import { serverEnv } from '../../../lib/server-env';

export const prerender = false;

// Publicar cambios (botón del panel). El middleware ya exigió sesión, Origin y rate limit de mutaciones.
// Formulario clásico: 303 al panel con el resultado. Con `Accept: application/json` responde JSON y el estado HTTP real.
export const POST: APIRoute = adminPost(async ({ request, db, email }) => {
  const result = await publish(db, { hookUrl: serverEnv().DEPLOY_HOOK_URL, actor: email, onlyIfDirty: true, promoteTexts: true });
  const outcome = PUBLISH_OUTCOMES[result.status];
  if ((request.headers.get('accept') ?? '').includes('application/json')) {
    const headers: Record<string, string> = result.status === 'cooldown' ? { 'Retry-After': String(result.retryAfterSeconds) } : {};
    return json(outcome.http, { status: result.status, ...(result.status === 'cooldown' ? { retryAfterSeconds: result.retryAfterSeconds } : {}) }, headers);
  }
  return see(`/admin?p=${outcome.key}`);
});
