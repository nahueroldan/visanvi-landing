import type { APIRoute } from 'astro';
import { adminPost, readForm, see } from '../../../../../lib/admin-http';
import { updateEvent } from '../../../../../lib/events-repo';
import { parseEventForm, parseEventId } from '../../../../../lib/event-form';
import { setFlash } from '../../../../../lib/flash';
import { problem } from '../../../../../lib/http';

export const prerender = false;

export const POST: APIRoute = adminPost(async ({ request, params, db, email, cookies, url }) => {
  const id = parseEventId(params.id);
  if (!id) return problem(request, 404);
  const form = await readForm(request);
  if (!form) return problem(request, 400);
  const parsed = parseEventForm(form);
  if (!parsed.ok) {
    setFlash(cookies, url, { form: id, errors: parsed.errors as Record<string, string>, values: parsed.values });
    return see(`/admin/eventos/${id}`);
  }
  const found = await updateEvent(db, email, id, parsed.value);
  return see(found ? '/admin/eventos?ok=guardado' : '/admin/eventos?ok=noexiste');
});
