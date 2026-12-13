// Mensaje de un solo uso entre un POST con errores y el formulario que se vuelve a mostrar (patrón POST + redirect).
// Va en una cookie HttpOnly de 2 minutos: así los datos del formulario no pasan por la URL ni por los logs.
import type { FormValues } from './event-form';
import type { CookieJar } from './session';
import { cookieOptions, isLoopbackHttp } from './session';

export interface Flash<V = FormValues> {
  /** Formulario al que pertenece: `nuevo`, el id del evento, `galeria-nueva` o el id del archivo. */
  form: string;
  errors: Record<string, string>;
  values: V;
}

const MAX_COOKIE_VALUE = 3500;
export const DESCRIPTION_LOST = 'No pudimos conservar la descripción: volvé a pegarla';
export const flashCookieName = (url: URL): string => (isLoopbackHttp(url) ? 'flash' : '__Host-flash');

export function setFlash(jar: CookieJar, url: URL, flash: Flash<Record<string, string>>): void {
  let value = Buffer.from(JSON.stringify(flash)).toString('base64url');
  if (value.length > MAX_COOKIE_VALUE) {
    // Un navegador descarta cookies de más de 4 KB: se prioriza mostrar los errores y se suelta la descripción.
    const lost = flash.values.description !== undefined && flash.values.description !== '';
    const errors = lost && !flash.errors.description ? { ...flash.errors, description: DESCRIPTION_LOST } : flash.errors;
    value = Buffer.from(JSON.stringify({ ...flash, errors, values: { ...flash.values, description: '' } })).toString('base64url');
  }
  jar.set(flashCookieName(url), value, cookieOptions(url, 120));
}

const isStrings = (o: unknown): o is Record<string, string> => !!o && typeof o === 'object' && Object.values(o).every((v) => typeof v === 'string');

/** Lee y borra el mensaje. Devuelve null si no hay, está mal formado o es de otro formulario. */
export function takeFlash<V = FormValues>(jar: CookieJar, url: URL, form: string): Flash<V> | null {
  const name = flashCookieName(url);
  const raw = jar.get(name)?.value;
  if (raw === undefined) return null;
  jar.delete(name, { path: '/', secure: !isLoopbackHttp(url), httpOnly: true, sameSite: 'lax' });
  try {
    const f = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<Flash<unknown>>;
    if (f.form !== form || !isStrings(f.errors) || !isStrings(f.values)) return null;
    return { form: f.form, errors: f.errors, values: f.values as V };
  } catch {
    return null;
  }
}
