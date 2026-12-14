// Utilidades de los endpoints del panel: usuario, respuestas y mensajes de resultado (sin imports de Astro).
import type { Db } from './db';
import { getDb } from './db';
import { problem } from './http';
import type { CookieJar } from './session';
import { serverEnv } from './server-env';

export const NO_STORE = { 'Cache-Control': 'no-store' };

/** 303 hacia una ruta fija del panel (nunca desde un parámetro del request). */
export const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, ...NO_STORE } });

/** Mensajes de resultado que muestran las páginas (se eligen por clave: la URL nunca aporta texto). */
export interface EventMessage { text: string; /** Si es true, el texto termina con "desde el " y sigue el link al Panel. */ panel?: boolean }
export const EVENT_MESSAGES: Record<string, EventMessage> = {
  creado_borrador: { text: 'Evento creado como borrador. Los borradores no aparecen en el sitio.' },
  creado_publicado: { text: 'Evento creado. Todavía no está en el sitio: publicá los cambios desde el ', panel: true },
  duplicado: { text: 'Ese evento ya se había creado (el formulario se envió dos veces).' },
  guardado: { text: 'Cambios guardados. Todavía no está en el sitio: publicá los cambios desde el ', panel: true },
  estado: { text: 'Estado actualizado. Todavía no está en el sitio: publicá los cambios desde el ', panel: true },
  borrado: { text: 'Evento movido a la papelera. Podés restaurarlo durante 30 días. Para sacarlo del sitio, publicá los cambios desde el ', panel: true },
  restaurado: { text: 'Evento restaurado como borrador. Los borradores no aparecen en el sitio.' },
  noexiste: { text: 'No se encontró ese evento (o ya estaba en la papelera).' },
};

/** Mensajes de resultado de la galería (mismas reglas que EVENT_MESSAGES). */
export const MEDIA_MESSAGES: Record<string, EventMessage> = {
  creado_borrador: { text: 'Archivo guardado como borrador. Los borradores no aparecen en el sitio.' },
  creado_publicado: { text: 'Archivo guardado. Todavía no está en el sitio: publicá los cambios desde el ', panel: true },
  duplicado: { text: 'Ese archivo ya se había guardado (el formulario se envió dos veces).' },
  en_uso: { text: 'Ese archivo ya está en la galería. Elegí otro.' },
  guardado: { text: 'Cambios guardados. Todavía no está en el sitio: publicá los cambios desde el ', panel: true },
  estado: { text: 'Estado actualizado. Todavía no está en el sitio: publicá los cambios desde el ', panel: true },
  borrado: { text: 'Archivo movido a la papelera. Podés restaurarlo durante 30 días; después se borra para siempre. Para sacarlo del sitio, publicá los cambios desde el ', panel: true },
  restaurado: { text: 'Archivo restaurado como borrador. Los borradores no aparecen en el sitio.' },
  noexiste: { text: 'No se encontró ese archivo (o ya estaba en la papelera).' },
};

/** Mensajes de resultado de /admin/textos (mismas reglas que EVENT_MESSAGES). */
const PENDING = 'Todavía no está en el sitio: mirá cómo queda en la vista previa y después publicá los cambios desde el ';
export const TEXT_MESSAGES: Record<string, EventMessage> = {
  guardado: { text: `Texto guardado como borrador. ${PENDING}`, panel: true },
  original: { text: `Listo: vuelve el texto original. ${PENDING}`, panel: true },
  descartado: { text: 'Listo: se deshizo el cambio sin publicar.' },
  sin_cambios: { text: 'No había nada para cambiar.' },
  agregado: { text: `Agregado. ${PENDING}`, panel: true },
  duplicado: { text: 'Eso ya se había agregado (el formulario se envió dos veces).' },
  movido: { text: `Orden actualizado. ${PENDING}`, panel: true },
  oculto: { text: `Listo: queda oculto. ${PENDING}`, panel: true },
  visible: { text: `Listo: vuelve a mostrarse. ${PENDING}`, panel: true },
  borrado: { text: `Borrado. ${PENDING}`, panel: true },
  conflicto: { text: 'Alguien más cambió esta lista mientras la editabas. Recargamos lo último: revisá y repetí tu cambio.' },
  limite: { text: 'Llegaste al máximo de la lista. Borrá o reemplazá alguno antes de agregar más.' },
  noexiste: { text: 'No se encontró ese elemento (quizás ya se borró).' },
};

export const WHEN_LIVE_MEDIA = 'Los borradores no aparecen en el sitio. Los cambios a fotos y videos ya publicados salen al apretar Publicar cambios o, a más tardar, en la actualización automática de las 3 de la mañana.';

/** Lo que se le dice a quien edita sobre cuándo sale un cambio al sitio. */
export const WHEN_LIVE = 'Los borradores no aparecen en el sitio. Los cambios a eventos ya publicados salen al apretar Publicar cambios o, a más tardar, en la actualización automática de las 3 de la mañana.';

export interface AdminCall {
  request: Request;
  params: Record<string, string | undefined>;
  cookies: CookieJar;
  url: URL;
  email: string;
  db: Db;
}

/**
 * Envoltorio de los endpoints POST del panel: exige usuario y base, y convierte cualquier error inesperado
 * (por ejemplo de la base) en una página amigable (o JSON si el cliente lo pide) en vez de un 500 pelado.
 * Del error solo se registra el nombre y el código, nunca el mensaje (puede traer datos o la URL de la base).
 */
export function adminPost(fn: (c: AdminCall) => Promise<Response>) {
  return async (ctx: { request: Request; params: Record<string, string | undefined>; locals: { user?: { email: string } }; cookies: CookieJar; url: URL }): Promise<Response> => {
    const user = ctx.locals.user;
    if (!user) return problem(ctx.request, 401);
    const db = await getDb('rw', serverEnv());
    if (!db) return problem(ctx.request, 503);
    try {
      return await fn({ request: ctx.request, params: ctx.params, cookies: ctx.cookies, url: ctx.url, email: user.email, db });
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      console.error(`[admin] error en ${new URL(ctx.request.url).pathname}: ${e instanceof Error ? e.name : 'error'}${typeof code === 'string' ? ` (${code})` : ''}`);
      return problem(ctx.request, 500);
    }
  };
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
  ok: { text: 'Listo: el sitio se actualiza en unos minutos. Si no ves los cambios después de un rato, avisale al desarrollador: no verificamos que la publicación termine bien.', warn: false },
  nada: { text: 'No hay cambios para publicar.', warn: false },
  espera: { text: 'Acabás de publicar. Esperá un par de minutos antes de volver a hacerlo.', warn: true },
  sin_hook: { text: 'La publicación no está configurada (falta el deploy hook). Los cambios siguen guardados.', warn: true },
  fallo: { text: 'No se pudo avisar a Vercel. Los cambios siguen guardados: probá de nuevo en unos minutos.', warn: true },
};
