import type { APIRoute } from 'astro';
import { adminContext, notFound, readForm, see } from '../../../../../lib/admin-http';
import { setEventStatus } from '../../../../../lib/events-repo';
import { parseEventId } from '../../../../../lib/event-form';
import { json } from '../../../../../lib/http';

export const prerender = false;

// Pasar a borrador o publicado (campo `status`).
export const POST: APIRoute = async ({ request, params, locals }) => {
  const id = parseEventId(params.id);
  if (!id) return notFound();
  const c = await adminContext(locals);
  if (c instanceof Response) return c;
  const status = (await readForm(request))?.get('status');
  if (status !== 'draft' && status !== 'published') return json(400, { error: 'bad_request' });
  const found = await setEventStatus(c.db, c.email, id, status);
  return see(found ? '/admin/eventos?ok=estado' : '/admin/eventos?ok=noexiste');
};
