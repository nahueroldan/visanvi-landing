import type { APIRoute } from 'astro';
import { adminPost, see } from '../../../../lib/admin-http';
import { json } from '../../../../lib/http';
import { clearSessionCookie, deleteAllSessions } from '../../../../lib/session';

export const prerender = false;

// Cierra las sesiones de TODAS las admins, incluida la de quien lo usa (por ejemplo si se perdió un celular).
// Cada una tiene que volver a entrar con Google. Se llega desde la página de confirmación /admin/sesiones/cerrar-todas.
// A diferencia de /revoke-all (solo las propias), acá no se mira a quién pertenece cada sesión.
export const POST: APIRoute = adminPost(async ({ request, url, cookies, db, email }) => {
  const result = await deleteAllSessions(db, email);
  clearSessionCookie(cookies, url);
  if ((request.headers.get('accept') ?? '').includes('application/json')) return json(200, result);
  return see('/es/');
});
