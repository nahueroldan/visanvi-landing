import type { APIRoute } from 'astro';
import { adminContext, PUBLISH_OUTCOMES, see } from '../../../lib/admin-http';
import { json } from '../../../lib/http';
import { publish } from '../../../lib/publish';
import { serverEnv } from '../../../lib/server-env';

export const prerender = false;

// Publicar cambios (botón del panel). El middleware ya exigió sesión, Origin y rate limit de mutaciones.
// Formulario clásico: 303 al panel con el resultado. Con `Accept: application/json` responde JSON y el estado HTTP real.
export const POST: APIRoute = async ({ request, locals }) => {
  const c = await adminContext(locals);
  if (c instanceof Response) return c;
  const result = await publish(c.db, { hookUrl: serverEnv().DEPLOY_HOOK_URL, actor: c.email, onlyIfDirty: true });
  const outcome = PUBLISH_OUTCOMES[result.status];
  if ((request.headers.get('accept') ?? '').includes('application/json')) {
    const headers: Record<string, string> = result.status === 'cooldown' ? { 'Retry-After': String(result.retryAfterSeconds) } : {};
    return json(outcome.http, { status: result.status, ...(result.status === 'cooldown' ? { retryAfterSeconds: result.retryAfterSeconds } : {}) }, headers);
  }
  return see(`/admin?p=${outcome.key}`);
};
