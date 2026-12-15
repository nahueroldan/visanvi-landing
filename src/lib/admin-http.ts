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
export interface EventMessage { text: string; /** true: aviso grande (letra de 24 px), para lo que se acaba de guardar. */ big?: boolean; /** true: lo guardado todavía no se ve en la página, y la pantalla ofrece "Ver cómo queda" y "Terminé, quiero publicar". */ pending?: boolean }
export const EVENT_MESSAGES: Record<string, EventMessage> = {
  creado_borrador: { text: 'Listo, lo guardaste. Todavía no se muestra en la página: cuando quieras, elegí "Sí" en "¿Mostrar en la página?".', big: true },
  creado_publicado: { text: 'Listo, lo guardaste. Todavía no se ve en la página: falta publicar.', big: true, pending: true },
  duplicado: { text: 'Ese taller o feria ya estaba guardado (se apretó el botón dos veces). No pasa nada, no se repitió.' },
  guardado: { text: 'Listo, guardaste los cambios. Todavía no se ven en la página: falta publicar.', pending: true },
  estado: { text: 'Listo, lo cambiaste. Todavía no se ve en la página: falta publicar.', pending: true },
  borrado: { text: 'Listo, lo sacaste de la página. Se puede recuperar durante 30 días. Para que deje de verse, falta publicar.', pending: true },
  restaurado: { text: 'Listo, lo recuperaste. Todavía no se muestra en la página: cuando quieras, elegí "Sí" en "¿Mostrar en la página?".' },
  noexiste: { text: 'No encontramos ese taller o feria (quizás ya lo sacaste de la página). No pasa nada, no se perdió nada.' },
};

/** Mensajes de resultado de Fotos y videos (mismas reglas que EVENT_MESSAGES). */
export const MEDIA_MESSAGES: Record<string, EventMessage> = {
  creado_borrador: { text: 'Listo, guardaste el archivo. Todavía no se muestra en la página: cuando quieras, elegí "Sí" en "¿Mostrar en la página?".', big: true },
  creado_publicado: { text: 'Listo, guardaste el archivo. Todavía no se ve en la página: falta publicar.', big: true, pending: true },
  duplicado: { text: 'Ese archivo ya estaba guardado (se apretó el botón dos veces). No pasa nada, no se repitió.' },
  en_uso: { text: 'Ese archivo ya está en Fotos y videos. Elegí otro.' },
  guardado: { text: 'Listo, guardaste los cambios. Todavía no se ven en la página: falta publicar.', pending: true },
  estado: { text: 'Listo, lo cambiaste. Todavía no se ve en la página: falta publicar.', pending: true },
  borrado: { text: 'Listo, lo sacaste de la página. Se puede recuperar durante 30 días; después se borra para siempre. Para que deje de verse, falta publicar.', pending: true },
  restaurado: { text: 'Listo, lo recuperaste. Todavía no se muestra en la página: cuando quieras, elegí "Sí" en "¿Mostrar en la página?".' },
  noexiste: { text: 'No encontramos ese archivo (quizás ya lo sacaste de la página). No pasa nada, no se perdió nada.' },
};

/** Mensajes de resultado de "Cambiar un texto" (mismas reglas que EVENT_MESSAGES). */
export const TEXT_MESSAGES: Record<string, EventMessage> = {
  seccion: { text: 'Listo, guardamos tus cambios. Todavía no se ven en la página.' },
  repetido: { text: 'Esos cambios ya estaban guardados (se apretó el botón dos veces). No pasa nada, no se repitieron.' },
  guardado: { text: 'Listo, guardaste el texto. Todavía no se ve en la página: falta publicar.', pending: true },
  original: { text: 'Listo: vuelve el texto de siempre. Todavía no se ve en la página: falta publicar.', pending: true },
  descartado: { text: 'Listo: volvió el texto que ya estaba en la página.' },
  parte_descartada: { text: 'Listo: los textos de esta parte volvieron a como están en la página.' },
  anterior: { text: 'Listo, guardaste el texto anterior. Todavía no se ve en la página: cuando termines, publicá.' },
  sin_cambios: { text: 'No había nada para cambiar. No pasa nada.' },
  agregado: { text: 'Listo, lo agregaste. Todavía no se ve en la página: falta publicar.', pending: true },
  duplicado: { text: 'Eso ya estaba agregado (se apretó el botón dos veces). No pasa nada, no se repitió.' },
  movido: { text: 'Listo, cambiaste el lugar. Todavía no se ve en la página: falta publicar.', pending: true },
  oculto: { text: 'Listo: por ahora no se muestra. Todavía no se ve el cambio en la página: falta publicar.', pending: true },
  visible: { text: 'Listo: vuelve a mostrarse. Todavía no se ve el cambio en la página: falta publicar.', pending: true },
  borrado: { text: 'Listo, lo borraste. Todavía no se ve el cambio en la página: falta publicar.', pending: true },
  conflicto: { text: 'Otra persona cambió esta lista mientras la editabas. Mostramos lo último: revisá y volvé a hacer tu cambio. No se perdió nada.' },
  limite: { text: 'Llegaste al máximo de la lista. Borrá alguno antes de agregar más.' },
  noexiste: { text: 'No encontramos ese elemento (quizás ya lo borraste). No pasa nada, no se perdió nada.' },
};

export const WHEN_LIVE_MEDIA = 'Lo que elegís "Todavía no" no se ve en la página. Los cambios en lo que ya se ve salen cuando publicás o, a más tardar, en la actualización automática de las 3 de la mañana.';

/** Lo que se le dice a quien edita sobre cuándo sale un cambio a la página. */
export const WHEN_LIVE = 'Lo que elegís "Todavía no" no se ve en la página. Los cambios en lo que ya se ve salen cuando publicás o, a más tardar, en la actualización automática de las 3 de la mañana.';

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
  ok: { text: 'Listo: la página se está actualizando. Tarda unos minutos. Si pasado un rato no ves los cambios, avisanos por WhatsApp.', warn: false },
  nada: { text: 'No hay nada para publicar. Todo está al día.', warn: false },
  espera: { text: 'Acabás de publicar. Esperá un par de minutos antes de volver a hacerlo. No pasa nada, tus cambios están guardados.', warn: true },
  sin_hook: { text: 'Todavía no se puede publicar: falta una configuración. Tus cambios están guardados, no se perdió nada. Avisale a quien te armó la página.', warn: true },
  fallo: { text: 'No pudimos publicar ahora. Tus cambios están guardados, no se perdió nada. Probá de nuevo en unos minutos.', warn: true },
};
