import type { APIRoute } from 'astro';
import { adminPost, readForm, see } from '../../../../../lib/admin-http';
import { setEventStatus } from '../../../../../lib/events-repo';
import { parseEventId } from '../../../../../lib/event-form';
import { problem } from '../../../../../lib/http';

export const prerender = false;

// Pasar a borrador o publicado (campo `status`).
export const POST: APIRoute = adminPost(async ({ request, params, db, email }) => {
  const id = parseEventId(params.id);
  if (!id) return problem(request, 404);
  const status = (await readForm(request))?.get('status');
  if (status !== 'draft' && status !== 'published') return problem(request, 400);
  const found = await setEventStatus(db, email, id, status);
  return see(found ? '/admin/eventos?ok=estado' : '/admin/eventos?ok=noexiste');
});
