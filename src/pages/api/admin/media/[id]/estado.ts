import type { APIRoute } from 'astro';
import { adminPost, readForm, see } from '../../../../../lib/admin-http';
import { problem } from '../../../../../lib/http';
import { GALLERY_LINK } from '../../../../../lib/media-form';
import { parseMediaId } from '../../../../../lib/media-form';
import { setMediaStatus } from '../../../../../lib/media-repo';

export const prerender = false;

// Pasar a borrador o publicado (campo `status`).
export const POST: APIRoute = adminPost(async ({ request, params, db, email }) => {
  const id = parseMediaId(params.id);
  if (!id) return problem(request, 404, {}, GALLERY_LINK);
  const status = (await readForm(request))?.get('status');
  if (status !== 'draft' && status !== 'published') return problem(request, 400);
  const found = await setMediaStatus(db, email, id, status);
  return see(found ? '/admin/galeria?ok=estado' : '/admin/galeria?ok=noexiste');
});
