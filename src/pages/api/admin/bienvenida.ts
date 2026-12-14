import type { APIRoute } from 'astro';
import { readForm, see } from '../../../lib/admin-http';
import { problem } from '../../../lib/http';
import { hideWelcome, showWelcomeAgain } from '../../../lib/welcome';

export const prerender = false;

// "Entendido, no mostrar más" (accion=ocultar) y "Ver la bienvenida otra vez" (accion=ver). Es un formulario común, sin JavaScript.
// El middleware ya exigió sesión, Origin y rate limit; no toca la base: solo guarda una cookie de este navegador.
export const POST: APIRoute = async ({ request, locals, cookies, url }) => {
  if (!locals.user) return problem(request, 401);
  const form = await readForm(request);
  const accion = form?.get('accion');
  if (accion === 'ocultar') {
    hideWelcome(cookies, url);
    return see('/admin');
  }
  if (accion === 'ver') {
    showWelcomeAgain(cookies, url);
    return see('/admin');
  }
  return problem(request, 400);
};
