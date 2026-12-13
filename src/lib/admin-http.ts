// Utilidades de los endpoints del panel: usuario, respuestas y mensajes de resultado (sin imports de Astro).
import type { Db } from './db';
import { getDb } from './db';
import { json } from './http';
import { serverEnv } from './server-env';

export const NO_STORE = { 'Cache-Control': 'no-store' };

/** 303 hacia una ruta fija del panel (nunca desde un parámetro del request). */
export const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, ...NO_STORE } });

export const notFound = (): Response => json(404, { error: 'not_found' });

/** Mensajes de resultado que muestran las páginas (se eligen por clave: la URL nunca aporta texto). */
export const EVENT_MESSAGES: Record<string, string> = {
  creado: 'Evento creado como borrador. Todavía no está en el sitio: publicá los cambios cuando quieras.',
  guardado: 'Cambios guardados.',
  estado: 'Estado actualizado.',
  borrado: 'Evento movido a la papelera. Podés restaurarlo durante 30 días.',
  restaurado: 'Evento restaurado como borrador.',
  noexiste: 'No se encontró ese evento (o ya estaba en la papelera).',
};

/** Usuario y base listos para una mutación, o la respuesta de error que corresponde. */
export async function adminContext(locals: { user?: { email: string } }): Promise<{ email: string; db: Db } | Response> {
  const user = locals.user;
  if (!user) return json(401, { error: 'unauthorized' });
  const db = await getDb('rw', serverEnv());
  if (!db) return json(503, { error: 'not_configured' });
  return { email: user.email, db };
}

export const MAX_FORM_BYTES = 64 * 1024;

/** Cuerpo de un formulario HTML clásico. null si no lo es o es demasiado grande. */
export async function readForm(request: Request): Promise<FormData | null> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)/i.test(type)) return null;
  if (Number(request.headers.get('content-length') ?? 0) > MAX_FORM_BYTES) return null;
  try {
    return await request.formData();
  } catch {
    return null;
  }
}
