import type { APIRoute } from 'astro';
import { adminPost, readForm, see } from '../../../../lib/admin-http';
import { fieldSlug, getField, screenOf, screensOf } from '../../../../lib/editable-texts';
import { setFlash } from '../../../../lib/flash';
import { problem } from '../../../../lib/http';
import { discardText, resetText, savePair, saveText } from '../../../../lib/texts-repo';

export const prerender = false;

// Editar un texto (una pantalla por texto). Campos: `key`, `accion` = guardar | siguiente | original | descartar, y `value`.
// En la pantalla del título también viene `highlight` (la palabra en verde): se guardan juntos.
// El middleware ya exigió sesión, Origin y rate limit. Solo se aceptan claves de la lista blanca.
export const POST: APIRoute = adminPost(async ({ request, db, email, cookies, url }) => {
  const form = await readForm(request);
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
