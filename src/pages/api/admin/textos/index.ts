import type { APIRoute } from 'astro';
import { z } from 'zod';
import { adminPost, readForm, see } from '../../../../lib/admin-http';
import { isFormToken } from '../../../../lib/event-form';
import { fieldSlug, getField, parseSection, screenOf, screensOf } from '../../../../lib/editable-texts';
import { setFlash } from '../../../../lib/flash';
import { problem } from '../../../../lib/http';
import { discardText, resetText, savePair, saveSection, saveText } from '../../../../lib/texts-repo';

export const prerender = false;

// Editar un texto (una pantalla por texto). Campos: `key`, `accion` = guardar | siguiente | original | descartar, y `value`.
// En la pantalla del título también viene `highlight` (la palabra en verde): se guardan juntos.
// El middleware ya exigió sesión, Origin y rate limit. Solo se aceptan claves de la lista blanca.

// Editor en línea de una sección: `modo=guardar-seccion`, `seccion`, `form_token` (un solo uso) y, por cada texto cambiado,
// `v.<clave>` (el texto) y `rev.<clave>` (la versión que se leyó al abrir la pantalla). Todo o nada (saveSection).
const sectionBody = z.object({
  seccion: z.string().refine((v) => parseSection(v) !== null),
  form_token: z.string().refine(isFormToken),
  entries: z.array(z.object({ key: z.string().refine((k) => getField(k) !== null), value: z.string().max(2000), rev: z.number().int().min(0) })).min(1).max(20),
});

/** La cookie del aviso tiene tope (4 KB): si lo escrito no entra, se conservan los textos con error y los demás se sueltan. */
const fitFlash = (values: Record<string, string>, errors: Record<string, string>): Record<string, string> =>
  Buffer.from(JSON.stringify({ errors, values })).toString('base64url').length > 3000 ? Object.fromEntries(Object.entries(values).filter(([k]) => k in errors)) : values;

export const POST: APIRoute = adminPost(async ({ request, db, email, cookies, url }) => {
  const form = await readForm(request);
  if (form?.get('modo') === 'guardar-seccion') {
    const entries = [...form.keys()].filter((k) => k.startsWith('v.')).map((k) => {
      const key = k.slice(2);
      return { key, value: form.get(k), rev: /^\d{1,9}$/.test(String(form.get(`rev.${key}`))) ? Number(form.get(`rev.${key}`)) : NaN };
    });
    const body = sectionBody.safeParse({ seccion: form.get('seccion'), form_token: form.get('form_token'), entries });
    if (!body.success) return problem(request, 400);
    const section = parseSection(body.data.seccion)!;
    const r = await saveSection(db, email, body.data.entries, body.data.form_token);
    if (r.ok) return see(`/admin/textos?ok=${r.saved.length ? 'seccion' : 'sin_cambios'}&s=${section.id}`);
    if (r.reason === 'duplicate') return see(`/admin/textos?ok=repetido&s=${section.id}`);
    // Con errores no se guardó NADA: la pantalla vuelve al editor con el error junto a cada texto y lo escrito conservado.
    const values = Object.fromEntries(body.data.entries.map((e) => [e.key, e.value]));
    setFlash(cookies, url, { form: section.id, errors: r.errors, values: fitFlash(values, r.errors) });
    return see(`/admin/textos/${section.id}`);
  }
  const asked = getField(form?.get('key'));
  const accion = form?.get('accion');
  if (!form || !asked || (accion !== 'guardar' && accion !== 'siguiente' && accion !== 'original' && accion !== 'descartar')) return problem(request, 400);
  const field = screenOf(asked);
  const screen = `/admin/textos/${field.section}/${fieldSlug(field)}`;
  const back = (ok: string) => see(`${screen}?ok=${ok}`);
  if (accion === 'original') return back((await resetText(db, email, field.key)) ? 'original' : 'sin_cambios');
  if (accion === 'descartar') return back((await discardText(db, email, field.key)) ? 'descartado' : 'sin_cambios');

  const value = form.get('value');
  const sent: Record<string, string> = { [field.key]: typeof value === 'string' ? value : '' };
  let errors: Record<string, string> | null = null;
  let changed = false;
  if (field.key === 'hero.title') {
    const hi = form.get('highlight');
    sent['hero.highlight'] = typeof hi === 'string' ? hi : '';
    const r = await savePair(db, email, value, hi);
    if (!r.ok) errors = { ...(r.errors.title ? { 'hero.title': r.errors.title } : {}), ...(r.errors.highlight ? { 'hero.highlight': r.errors.highlight } : {}) };
    else changed = r.changed;
  } else {
    const r = await saveText(db, email, field.key, value);
    if (!r.ok) errors = { [field.key]: r.error };
    else changed = r.changed;
  }
  if (errors) {
    setFlash(cookies, url, { form: field.key, errors, values: sent });
    return see(screen);
  }
  if (accion === 'siguiente') {
    // Al siguiente texto de la sección; si era el último, a la lista de la sección.
    const all = screensOf(field.section);
    const next = all[all.findIndex((t) => t.key === field.key) + 1];
    const ok = changed ? '?ok=anterior' : '';
    return see(next ? `/admin/textos/${next.section}/${fieldSlug(next)}${ok}` : `/admin/textos/${field.section}?ok=${changed ? 'guardado' : 'sin_cambios'}`);
  }
  return back(changed ? 'guardado' : 'sin_cambios');
});
