import type { APIRoute } from 'astro';
import { adminContext, notFound, readForm, see } from '../../../../../lib/admin-http';
import { updateEvent } from '../../../../../lib/events-repo';
import { parseEventForm, parseEventId } from '../../../../../lib/event-form';
import { setFlash } from '../../../../../lib/flash';
import { json } from '../../../../../lib/http';

export const prerender = false;

export const POST: APIRoute = async ({ request, params, locals, cookies, url }) => {
  const id = parseEventId(params.id);
  if (!id) return notFound();
  const c = await adminContext(locals);
  if (c instanceof Response) return c;
  const form = await readForm(request);
  if (!form) return json(400, { error: 'bad_request' });
  const parsed = parseEventForm(form);
  if (!parsed.ok) {
    setFlash(cookies, url, { form: id, errors: parsed.errors as Record<string, string>, values: parsed.values });
    return see(`/admin/eventos/${id}`);
  }
  const found = await updateEvent(c.db, c.email, id, parsed.value);
  return see(found ? '/admin/eventos?ok=guardado' : '/admin/eventos?ok=noexiste');
};
