// Formularios de la galería del panel: lectura de FormData y validación. Sin imports de Astro (se prueba con Vitest).
import { z } from 'astro/zod';
import { MAX_DIMENSION } from './media-rules';
import { GALLERY_CATEGORIES } from './schemas';

export const MEDIA_LIMITS = { caption: 120, alt_es: 200, url: 500 } as const;
export const SORT_MAX = 9999;
export const FORM_STATUSES = ['draft', 'published'] as const;

export const CATEGORY_LABELS: Record<(typeof GALLERY_CATEGORIES)[number], string> = { taller: 'Taller', macetas: 'Macetas', kokedamas: 'Kokedamas', ferias: 'Ferias' };

const noNul = (v: string) => !v.includes('\u0000');
const clean = (label: string, max: number) => z.string().trim().max(max, `${label}: máximo ${max} caracteres`).refine(noNul, `${label}: carácter no permitido`);

// Texto alternativo: lo leen los lectores de pantalla. Obligatorio, entre 5 y 200 caracteres.
const altText = clean('Descripción de la imagen', MEDIA_LIMITS.alt_es).min(5, 'Descripción de la imagen: escribí al menos 5 caracteres (qué se ve, para quien no puede verlo)');
const sortOrder = z
  .string()
  .trim()
  .transform((v) => (v === '' ? '0' : v))
  .pipe(z.string().regex(/^\d{1,4}$/, `Orden: un número entero entre 0 y ${SORT_MAX}`))
  .transform(Number);

const editShape = {
  caption: clean('Título', MEDIA_LIMITS.caption).transform((v) => (v === '' ? null : v)),
  alt_es: altText,
  category: z.enum(GALLERY_CATEGORIES, 'Categoría: elegí una de la lista'),
  sort_order: sortOrder,
  status: z.enum(FORM_STATUSES, 'Estado: elegí borrador o publicado'),
};
export const mediaEditSchema = z.object(editShape);
export type MediaEditInput = z.infer<typeof mediaEditSchema>;

const url = (label: string) => clean(label, MEDIA_LIMITS.url).transform((v) => (v === '' ? null : v));
const dimension = (label: string) =>
  z.string().trim().regex(/^\d{1,5}$/, `${label}: no pudimos leer el tamaño del archivo, volvé a elegirlo`).transform(Number).refine((n) => n >= 1 && n <= MAX_DIMENSION, `${label}: tiene que estar entre 1 y ${MAX_DIMENSION} px`);

export const mediaCreateSchema = z
  .object({
    ...editShape,
    type: z.enum(['image', 'video'], 'Tipo: elegí un archivo'),
    src: url('Archivo').pipe(z.string('Subí una foto o un video antes de guardar')),
    thumb_src: url('Miniatura'),
    poster: url('Imagen de portada'),
    width: dimension('Ancho'),
    height: dimension('Alto'),
  })
  .superRefine((m, ctx) => {
    if (m.type === 'image' && !m.thumb_src) ctx.addIssue({ code: 'custom', path: ['thumb_src'], message: 'Falta la miniatura de la foto: volvé a elegir el archivo' });
    if (m.type === 'video' && !m.poster) ctx.addIssue({ code: 'custom', path: ['poster'], message: 'Falta la imagen de portada del video: volvé a elegir el archivo' });
    if (m.type === 'image' && m.poster) ctx.addIssue({ code: 'custom', path: ['poster'], message: 'Una foto no lleva portada' });
    if (m.type === 'video' && m.thumb_src) ctx.addIssue({ code: 'custom', path: ['thumb_src'], message: 'Un video no lleva miniatura aparte' });
  });
export type MediaCreateInput = z.infer<typeof mediaCreateSchema>;

export const EDIT_FIELDS = ['caption', 'alt_es', 'category', 'sort_order', 'status'] as const;
export const CREATE_FIELDS = [...EDIT_FIELDS, 'type', 'src', 'thumb_src', 'poster', 'width', 'height'] as const;
export type EditField = (typeof EDIT_FIELDS)[number];
export type CreateField = (typeof CREATE_FIELDS)[number];
export type MediaValues = Record<CreateField, string>;

type Source = FormData | URLSearchParams | Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const getter = (data: Source) => (k: string) => (data instanceof FormData || data instanceof URLSearchParams ? text(data.get(k)) : text(data[k]));

export const emptyMediaValues = (): MediaValues => ({ caption: '', alt_es: '', category: 'taller', sort_order: '0', status: 'draft', type: '', src: '', thumb_src: '', poster: '', width: '', height: '' });

export type Parsed<T> = { ok: true; value: T; values: MediaValues } | { ok: false; errors: Record<string, string>; values: MediaValues };

function run<T>(schema: z.ZodType<T>, fields: readonly CreateField[], data: Source): Parsed<T> {
  const get = getter(data);
  const values = emptyMediaValues();
  for (const f of fields) values[f] = get(f);
  const r = schema.safeParse(values);
  if (r.success) return { ok: true, value: r.data, values };
  const errors: Record<string, string> = {};
  for (const issue of r.error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && !errors[field]) errors[field] = issue.message;
  }
  return { ok: false, errors, values };
}

export const parseEditForm = (data: Source) => run(mediaEditSchema, EDIT_FIELDS, data);
export const parseCreateForm = (data: Source) => run(mediaCreateSchema, CREATE_FIELDS, data);

/** Ids de ruta: los de la base (minúsculas, números y guiones). Cualquier otra forma es 404 sin tocar la base. */
export const MEDIA_ID_RE = /^[a-z0-9-]{1,80}$/;
export const parseMediaId = (v: unknown): string | null => (typeof v === 'string' && MEDIA_ID_RE.test(v) ? v : null);

/** Link de vuelta de las páginas de error de la galería. */
export const GALLERY_LINK = { href: '/admin/galeria', label: 'Volver a la galería' };
