import type { APIRoute } from 'astro';
import { adminPost, readForm, see } from '../../../../lib/admin-http';
import { createEvent } from '../../../../lib/events-repo';
import { isFormToken, parseEventForm } from '../../../../lib/event-form';
import { setFlash } from '../../../../lib/flash';
import { problem } from '../../../../lib/http';

export const prerender = false;

// Crear evento. El middleware ya exigió sesión, Origin y rate limit.
// El formulario trae un token de un solo uso (`form_token`): un doble clic o un reenvío no crea dos eventos.
export const POST: APIRoute = adminPost(async ({ request, db, email, cookies, url }) => {
  const form = await readForm(request);
  const token = form?.get('form_token');
  if (!form || !isFormToken(token)) return problem(request, 400);
  const parsed = parseEventForm(form);
  if (!parsed.ok) {
    setFlash(cookies, url, { form: 'nuevo', errors: parsed.errors as Record<string, string>, values: parsed.values });
    return see('/admin/eventos/nuevo');
  }
  const id = await createEvent(db, email, parsed.value, token);
  if (id === null) return see('/admin/eventos?ok=duplicado');
  return see(`/admin/eventos?ok=${parsed.value.status === 'published' ? 'creado_publicado' : 'creado_borrador'}`);
});
