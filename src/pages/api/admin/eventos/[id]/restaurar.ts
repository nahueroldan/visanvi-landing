import type { APIRoute } from 'astro';
import { adminPost, see } from '../../../../../lib/admin-http';
import { restoreEvent } from '../../../../../lib/events-repo';
import { parseEventId } from '../../../../../lib/event-form';
import { problem } from '../../../../../lib/http';

export const prerender = false;

export const POST: APIRoute = adminPost(async ({ request, params, db, email }) => {
  const id = parseEventId(params.id);
  if (!id) return problem(request, 404);
  const found = await restoreEvent(db, email, id);
  return see(found ? '/admin/eventos?ok=restaurado' : '/admin/eventos?ok=noexiste');
});
