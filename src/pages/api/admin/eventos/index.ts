import type { APIRoute } from 'astro';
import { adminContext, readForm, see } from '../../../../lib/admin-http';
import { createEvent } from '../../../../lib/events-repo';
import { parseEventForm } from '../../../../lib/event-form';
import { setFlash } from '../../../../lib/flash';
import { json } from '../../../../lib/http';

export const prerender = false;

// Crear evento. El middleware ya exigió sesión, Origin y rate limit.
export const POST: APIRoute = async ({ request, locals, cookies, url }) => {
  const c = await adminContext(locals);
  if (c instanceof Response) return c;
  const form = await readForm(request);
  if (!form) return json(400, { error: 'bad_request' });
  const parsed = parseEventForm(form);
  if (!parsed.ok) {
    setFlash(cookies, url, { form: 'nuevo', errors: parsed.errors as Record<string, string>, values: parsed.values });
    return see('/admin/eventos/nuevo');
  }
  await createEvent(c.db, c.email, parsed.value);
  return see('/admin/eventos?ok=creado');
};
