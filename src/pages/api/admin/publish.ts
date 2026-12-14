import type { APIRoute } from 'astro';
import { adminPost, PUBLISH_OUTCOMES, readForm, see } from '../../../lib/admin-http';
import { isFormToken } from '../../../lib/event-form';
import { json, problem } from '../../../lib/http';
import { publish } from '../../../lib/publish';
import { claimPublishToken } from '../../../lib/publish-flow';
import { serverEnv } from '../../../lib/server-env';

export const prerender = false;

// Publicar cambios. El middleware ya exigió sesión, Origin y rate limit de mutaciones.
// Desde la pantalla de 3 pasos el formulario trae un token de un solo uso (`form_token`) y se responde con un 303 a la pantalla
// de resultado; sin token (botón viejo o cliente JSON) se mantiene lo de siempre: 303 al inicio o JSON con el estado HTTP real.
export const POST: APIRoute = adminPost(async ({ request, db, email }) => {
  const form = (request.headers.get('accept') ?? '').includes('application/json') ? null : await readForm(request);
  const token = form?.get('form_token');
  if (form && token !== null && token !== undefined) {
    if (!isFormToken(token)) return problem(request, 400);
    // Mismo token otra vez (doble toque, recarga del envío): no se vuelve a publicar.
    if (!(await claimPublishToken(db, token))) return see('/admin/publicar/listo?r=repetido');
  }
  const result = await publish(db, { hookUrl: serverEnv().DEPLOY_HOOK_URL, actor: email, onlyIfDirty: true, promoteTexts: true });
  const outcome = PUBLISH_OUTCOMES[result.status];
  if ((request.headers.get('accept') ?? '').includes('application/json')) {
    const headers: Record<string, string> = result.status === 'cooldown' ? { 'Retry-After': String(result.retryAfterSeconds) } : {};
    return json(outcome.http, { status: result.status, ...(result.status === 'cooldown' ? { retryAfterSeconds: result.retryAfterSeconds } : {}) }, headers);
  }
  return see(form && token ? `/admin/publicar/listo?r=${outcome.key}` : `/admin?p=${outcome.key}`);
});
