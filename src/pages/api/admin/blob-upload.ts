import type { APIRoute } from 'astro';
import { handleUpload } from '@vercel/blob/client';
import { blobConfigured } from '../../../lib/blob-store';
import { authorizeUpload, MAX_UPLOAD_BODY_BYTES, parseUploadBody, UploadDenied } from '../../../lib/blob-upload';
import { getDb } from '../../../lib/db';
import { json } from '../../../lib/http';
import { serverEnv } from '../../../lib/server-env';

export const prerender = false;

// Token de subida directa a Blob (lo pide `upload()` de @vercel/blob/client desde el formulario de la galería).
// El middleware ya exigió sesión de admin, Origin y el rate limit general de mutaciones; acá se vuelve a exigir
// usuario y se aplica el límite de 30 archivos por hora por usuaria. NO depende de `onUploadCompleted`.
export const POST: APIRoute = async ({ request, locals }) => {
  const user = locals.user;
  if (!user) return json(401, { error: 'unauthorized' });
  const env = serverEnv();
  if (!blobConfigured(env)) return json(503, { error: 'upload_not_configured' });
  const db = await getDb('rw', env);
  if (!db) return json(503, { error: 'not_configured' });

  if (Number(request.headers.get('content-length') ?? 0) > MAX_UPLOAD_BODY_BYTES) return json(400, { error: 'bad_request' });
  let raw: unknown;
  try {
    raw = JSON.parse(await request.text());
  } catch {
    return json(400, { error: 'bad_request' });
  }
  const body = parseUploadBody(raw);
  if (!body) return json(400, { error: 'bad_request' });

  try {
    const result = await handleUpload({
      request,
      body,
      token: env.BLOB_READ_WRITE_TOKEN,
      onBeforeGenerateToken: (pathname, clientPayload) => authorizeUpload(db, user.email, pathname, clientPayload, new Date()),
    });
    return json(200, result);
  } catch (e) {
    if (e instanceof UploadDenied) return json(e.status, { error: e.code }, e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {});
    console.error(`[admin] blob-upload: ${e instanceof Error ? e.name : 'error'}`);
    return json(500, { error: 'server_error' });
  }
};
