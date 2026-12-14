import type { APIRoute } from 'astro';
import { adminPost, readForm, see } from '../../../../lib/admin-http';
import { getField } from '../../../../lib/editable-texts';
import { setFlash } from '../../../../lib/flash';
import { problem } from '../../../../lib/http';
import { discardText, resetText, saveText } from '../../../../lib/texts-repo';

export const prerender = false;

// Editar un texto suelto (campos `key`, `accion` = guardar | original | descartar, y `value`).
// El middleware ya exigió sesión, Origin y rate limit. Solo se aceptan claves de la lista blanca.
export const POST: APIRoute = adminPost(async ({ request, db, email, cookies, url }) => {
  const form = await readForm(request);
  const field = getField(form?.get('key'));
  const accion = form?.get('accion');
  if (!form || !field || (accion !== 'guardar' && accion !== 'original' && accion !== 'descartar')) return problem(request, 400);
  const back = (ok: string) => see(`/admin/textos/${field.section}?ok=${ok}#t-${field.key.replaceAll('.', '-')}`);
  if (accion === 'original') return back((await resetText(db, email, field.key)) ? 'original' : 'sin_cambios');
  if (accion === 'descartar') return back((await discardText(db, email, field.key)) ? 'descartado' : 'sin_cambios');
  const value = form.get('value');
  const r = await saveText(db, email, field.key, value);
  if (!r.ok) {
    setFlash(cookies, url, { form: field.section, errors: { [field.key]: r.error }, values: { [field.key]: typeof value === 'string' ? value : '' } });
    return see(`/admin/textos/${field.section}#t-${field.key.replaceAll('.', '-')}`);
  }
  return back(r.changed ? 'guardado' : 'sin_cambios');
});
