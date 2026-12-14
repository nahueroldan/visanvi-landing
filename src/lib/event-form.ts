// Formulario de eventos del panel: lectura de FormData y validación. Sin imports de Astro (se prueba con Vitest).
import { z } from 'astro/zod';
import { dbEventSchema, EVENT_TYPES } from './schemas';

export const EVENT_LIMITS = { title: 120, place: 160, description: 2000, whatsapp_message: 300, reserve_url: 500 } as const;
export const FORM_STATUSES = ['draft', 'published'] as const;
export const EVENT_FIELDS = ['title', 'type', 'date', 'start_time', 'end_time', 'place', 'description', 'reserve_url', 'whatsapp_message', 'status'] as const;
export type EventField = (typeof EVENT_FIELDS)[number];

// Postgres rechaza el carácter NUL en text: se descarta antes de llegar a la base.
const noNul = (v: string) => !v.includes('\u0000');
const clean = (label: string, max: number) =>
  z.string().trim().max(max, `${label}: tiene demasiadas letras (máximo ${max}). Sacá un poco y listo`).refine(noNul, `${label}: carácter no permitido`);
const required = (label: string, max: number) => clean(label, max).min(1, `${label}: obligatorio`);
const optional = (label: string, max: number) => clean(label, max).transform((v) => (v === '' ? null : v));

// Solo https, sin usuario ni contraseña, sin espacios, tabs ni comillas; se guarda la forma normalizada (`URL.href`).
const httpsLink = optional('Link para reservar', EVENT_LIMITS.reserve_url)
  .refine((v) => {
    if (v === null) return true;
    if (/[\s"'`<>]/.test(v) || !v.startsWith('https://')) return false;
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && u.username === '' && u.password === '';
    } catch {
      return false;
    }
  }, 'Link para reservar: pegá la dirección completa, que empiece con https://, sin espacios')
  .transform((v) => (v === null ? null : new URL(v).href));

export const YEAR_MIN = 2020;
export const YEAR_MAX = 2100;
const eventDate = dbEventSchema.shape.date.refine((d) => {
  const y = Number(d.slice(0, 4));
  return y >= YEAR_MIN && y <= YEAR_MAX;
}, `Día: el año tiene que estar entre ${YEAR_MIN} y ${YEAR_MAX}`);

const hhmm = dbEventSchema.shape.start_time;
const endTime = z.string().trim().transform((v) => (v === '' ? null : v)).pipe(hhmm.nullable());

export const eventFormSchema = z
  .object({
    title: required('Nombre', EVENT_LIMITS.title),
    type: z.enum(EVENT_TYPES, '¿Es taller o feria?: elegí una opción'),
    date: eventDate,
    start_time: hhmm,
    end_time: endTime,
    place: required('Lugar', EVENT_LIMITS.place),
    description: optional('Contá de qué se trata', EVENT_LIMITS.description),
    reserve_url: httpsLink,
    whatsapp_message: optional('Mensaje de WhatsApp', EVENT_LIMITS.whatsapp_message),
    status: z.enum(FORM_STATUSES, '¿Mostrar en la página?: elegí Sí o Todavía no'),
  })
  .refine((e) => e.end_time === null || e.end_time > e.start_time, { message: 'La hora en que termina tiene que ser después de la hora en que empieza', path: ['end_time'] });

export type EventInput = z.infer<typeof eventFormSchema>;

export type FormValues = Record<EventField, string>;
export type ParsedForm = { ok: true; value: EventInput } | { ok: false; errors: Partial<Record<EventField, string>>; values: FormValues };

const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** Valores crudos del formulario (solo los campos conocidos; los archivos se ignoran). */
export function rawValues(data: FormData | URLSearchParams | Record<string, unknown>): FormValues {
  const get = (k: string) => (data instanceof FormData || data instanceof URLSearchParams ? text(data.get(k)) : text(data[k]));
  return Object.fromEntries(EVENT_FIELDS.map((f) => [f, get(f)])) as FormValues;
}

export function parseEventForm(data: FormData | URLSearchParams | Record<string, unknown>): ParsedForm {
  const values = rawValues(data);
  const r = eventFormSchema.safeParse(values);
  if (r.success) return { ok: true, value: r.data };
  const errors: Partial<Record<EventField, string>> = {};
  for (const issue of r.error.issues) {
    const field = issue.path[0] as EventField | undefined;
    if (field && EVENT_FIELDS.includes(field) && !errors[field]) errors[field] = issue.message;
  }
  return { ok: false, errors, values };
}

/** Un taller o feria nuevo se muestra en la página por defecto ("¿Mostrar en la página?": Sí). */
export const emptyValues = (): FormValues => ({ title: '', type: 'taller', date: '', start_time: '', end_time: '', place: '', description: '', reserve_url: '', whatsapp_message: '', status: 'published' });

/** Campos que van dentro de "Agregar más datos (opcional)": el resto (nombre, tipo, día, hora y lugar) está siempre a la vista. */
export const MORE_FIELDS = ['end_time', 'description', 'reserve_url', 'whatsapp_message', 'status'] as const;

/** "Agregar más datos" se muestra abierto si ya hay algo cargado ahí (o se eligió "Todavía no") o si algún campo de adentro tiene un error. */
export function moreOpen(values: FormValues, errors: Partial<Record<EventField, string>>): boolean {
  return MORE_FIELDS.some((f) => !!errors[f]) || values.end_time !== '' || values.description !== '' || values.reserve_url !== '' || values.whatsapp_message !== '' || values.status !== 'published';
}

/** Los ids de ruta son los de la base: minúsculas, números y guiones (nada de `%2f`, `%25` ni `..`). */
export const EVENT_ID_RE = /^[a-z0-9-]{1,80}$/;
export const parseEventId = (v: unknown): string | null => (typeof v === 'string' && EVENT_ID_RE.test(v) ? v : null);

/** Vuelve a validar un valor ya parseado (defensa en profundidad del repositorio): lanza si no cumple. */
export const assertEventInput = (input: EventInput): EventInput =>
  eventFormSchema.parse(Object.fromEntries(EVENT_FIELDS.map((f) => [f, input[f] ?? ''])));

/** Token de un solo uso del formulario de alta (idempotencia ante doble clic): base64url de al menos 22 caracteres. */
export const isFormToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{22,64}$/.test(v);
