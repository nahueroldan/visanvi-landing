import type { APIRoute } from 'astro';
import { adminContext, notFound, see } from '../../../../../lib/admin-http';
import { restoreEvent } from '../../../../../lib/events-repo';
import { parseEventId } from '../../../../../lib/event-form';

export const prerender = false;

export const POST: APIRoute = async ({ params, locals }) => {
  const id = parseEventId(params.id);
  if (!id) return notFound();
  const c = await adminContext(locals);
  if (c instanceof Response) return c;
  const found = await restoreEvent(c.db, c.email, id);
  return see(found ? '/admin/eventos?ok=restaurado' : '/admin/eventos?ok=noexiste');
};
