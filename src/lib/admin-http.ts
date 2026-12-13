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

/** Resultado de publicar -> clave del mensaje (`?p=`), estado HTTP para clientes JSON y si es un aviso de problema. */
export const PUBLISH_OUTCOMES = {
  published: { key: 'ok', http: 200 },
  nothing_to_publish: { key: 'nada', http: 200 },
  cooldown: { key: 'espera', http: 429 },
  not_configured: { key: 'sin_hook', http: 503 },
  hook_failed: { key: 'fallo', http: 502 },
} as const;

export const PUBLISH_MESSAGES: Record<string, { text: string; warn: boolean }> = {
  ok: { text: 'Listo: los cambios estarán en el sitio en unos 2 minutos.', warn: false },
  nada: { text: 'No hay cambios para publicar.', warn: false },
  espera: { text: 'Acabás de publicar. Esperá un par de minutos antes de volver a hacerlo.', warn: true },
  sin_hook: { text: 'La publicación no está configurada (falta el deploy hook). Los cambios siguen guardados.', warn: true },
  fallo: { text: 'No se pudo avisar a Vercel. Los cambios siguen guardados: probá de nuevo en unos minutos.', warn: true },
};
