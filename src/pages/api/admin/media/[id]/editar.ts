import type { APIRoute } from 'astro';
import { adminPost, readForm, see } from '../../../../../lib/admin-http';
import { setFlash } from '../../../../../lib/flash';
import { problem } from '../../../../../lib/http';
import { GALLERY_LINK } from '../../../../../lib/media-form';
import { parseEditForm, parseMediaId } from '../../../../../lib/media-form';
import { updateMedia } from '../../../../../lib/media-repo';

export const prerender = false;

export const POST: APIRoute = adminPost(async ({ request, params, db, email, cookies, url }) => {
  const id = parseMediaId(params.id);
  if (!id) return problem(request, 404, {}, GALLERY_LINK);
  const form = await readForm(request);
  if (!form) return problem(request, 400);
  const parsed = parseEditForm(form);
  if (!parsed.ok) {
    setFlash(cookies, url, { form: id, errors: parsed.errors, values: parsed.values });
    return see(`/admin/galeria/${id}`);
  }
  const found = await updateMedia(db, email, id, parsed.value);
  return see(found ? '/admin/galeria?ok=guardado' : '/admin/galeria?ok=noexiste');
});
