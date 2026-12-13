import type { APIRoute } from 'astro';
import { adminPost, see } from '../../../../../lib/admin-http';
import { problem } from '../../../../../lib/http';
import { GALLERY_LINK } from '../../../../../lib/media-form';
import { parseMediaId } from '../../../../../lib/media-form';
import { deleteMedia } from '../../../../../lib/media-repo';

export const prerender = false;

// A la papelera (soft delete). Los blobs se borran recién cuando la purga elimina la fila, a los 30 días.
export const POST: APIRoute = adminPost(async ({ request, params, db, email }) => {
  const id = parseMediaId(params.id);
  if (!id) return problem(request, 404, {}, GALLERY_LINK);
  const found = await deleteMedia(db, email, id);
  return see(found ? '/admin/galeria?ok=borrado' : '/admin/galeria?ok=noexiste');
});
