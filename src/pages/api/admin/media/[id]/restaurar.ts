import type { APIRoute } from 'astro';
import { adminPost, see } from '../../../../../lib/admin-http';
import { problem } from '../../../../../lib/http';
import { GALLERY_LINK } from '../../../../../lib/media-form';
import { parseMediaId } from '../../../../../lib/media-form';
import { restoreMedia } from '../../../../../lib/media-repo';

export const prerender = false;

export const POST: APIRoute = adminPost(async ({ request, params, db, email }) => {
  const id = parseMediaId(params.id);
  if (!id) return problem(request, 404, {}, GALLERY_LINK);
  const found = await restoreMedia(db, email, id);
  return see(found ? '/admin/galeria?ok=restaurado' : '/admin/galeria?ok=noexiste');
});
