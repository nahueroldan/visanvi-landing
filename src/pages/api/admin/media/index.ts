import type { APIRoute } from 'astro';
import { adminPost, readForm, see } from '../../../../lib/admin-http';
import { createBlobStore } from '../../../../lib/blob-store';
import { isFormToken } from '../../../../lib/event-form';
import { setFlash } from '../../../../lib/flash';
import { json, problem, wantsHtml } from '../../../../lib/http';
import { parseCreateForm } from '../../../../lib/media-form';
import { mediaUrlsInUse, createMedia } from '../../../../lib/media-repo';
import { ownedUrls, verifyRegistration, type FileError } from '../../../../lib/media-register';
import { serverEnv } from '../../../../lib/server-env';

export const prerender = false;

const NEW_FORM = '/admin/galeria/nueva';
const FILE_FIELDS = ['src', 'thumb_src', 'poster', 'width', 'height'] as const;

// Registro server-side de un archivo que el navegador ya subió a Blob. El middleware ya exigió sesión, Origin y rate limit.
// Nada de lo que manda el navegador se da por bueno: la URL tiene que ser de NUESTRO store, y el tamaño, el tipo y los
// primeros bytes se verifican contra el blob real (head + Range). Si algo falla se borra el blob y se explica el motivo.
// Doble envío: el formulario trae un token de un solo uso (`form_token`), como el alta de eventos.
export const POST: APIRoute = adminPost(async ({ request, db, email, cookies, url }) => {
  const store = createBlobStore(serverEnv());
  if (!store) return json(503, { error: 'upload_not_configured' });
  const form = await readForm(request);
  const token = form?.get('form_token');
  if (!form || !isFormToken(token)) return problem(request, 400);

  const reject = (errors: Record<string, string>, values: Record<string, string>) => {
    if (!wantsHtml(request)) return json(422, { error: 'invalid', errors });
    setFlash(cookies, url, { form: 'galeria-nueva', errors, values });
    return see(NEW_FORM);
  };

  const parsed = parseCreateForm(form);
  if (!parsed.ok) return reject(parsed.errors, parsed.values);
  const m = parsed.value;
  const files = { type: m.type, src: m.src, thumb_src: m.thumb_src, poster: m.poster };

  const checked = await verifyRegistration(store, files);
  if (!checked.ok) {
    await discard(store, db, files);
    const e: FileError = checked.error;
    // Los archivos ya no existen (o no eran nuestros): el formulario vuelve sin ellos.
    return reject({ [e.field]: e.message, file: e.message }, { ...parsed.values, ...Object.fromEntries(FILE_FIELDS.map((f) => [f, ''])) });
  }

  // Las dimensiones reales (WebP) mandan sobre las que declara el navegador.
  const real = checked.files.find((f) => f.field === 'src' && f.width && f.height);
  const input = { ...m, width: real?.width ?? m.width, height: real?.height ?? m.height };

  let id: string | null;
  try {
    id = await createMedia(db, email, input, token);
  } catch (e) {
    // Índice único (migración 003): otra fila ya usa alguno de estos archivos. No se borra nada: es de la otra fila.
    if ((e as { code?: unknown }).code === '23505') return wantsHtml(request) ? see('/admin/galeria?ok=en_uso') : json(409, { error: 'file_in_use' });
    throw e;
  }
  if (id === null) return wantsHtml(request) ? see('/admin/galeria?ok=duplicado') : json(200, { duplicate: true });
  if (!wantsHtml(request)) return json(201, { id });
  return see(`/admin/galeria?ok=${m.status === 'published' ? 'creado_publicado' : 'creado_borrador'}`);
});

/**
 * Borra los blobs de un registro rechazado. Solo los que son de nuestro store con la forma esperada y que NINGUNA fila
 * usa (un registro forjado o repetido no puede borrar el archivo de una foto ya publicada).
 */
async function discard(store: NonNullable<ReturnType<typeof createBlobStore>>, db: Parameters<typeof mediaUrlsInUse>[0], files: Parameters<typeof ownedUrls>[1]) {
  try {
    const owned = ownedUrls(store, files);
    const used = new Set(await mediaUrlsInUse(db, owned));
    await store.del(owned.filter((u) => !used.has(u)));
  } catch (e) {
    // Si no se puede borrar, la purga de huérfanos lo hará al día siguiente.
    console.error(`[admin] media: no se pudo borrar un blob rechazado: ${e instanceof Error ? e.name : 'error'}`);
  }
}
