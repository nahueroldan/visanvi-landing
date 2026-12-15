import type { APIRoute } from 'astro';
import { adminPost, readForm, see } from '../../../../lib/admin-http';
import { LISTS, parseItemId, parseListId } from '../../../../lib/editable-texts';
import { isFormToken } from '../../../../lib/event-form';
import { setFlash } from '../../../../lib/flash';
import { problem } from '../../../../lib/http';
import { discardText, editList, type ListOp } from '../../../../lib/texts-repo';

export const prerender = false;

// Testimonios y preguntas frecuentes: `lista` (clients | faq), `accion` e `id` (de un ítem existente).
// El alta lleva un token de un solo uso (`form_token`): un doble clic no agrega dos veces.
const ACTIONS = ['agregar', 'guardar', 'subir', 'bajar', 'ocultar', 'mostrar', 'borrar', 'original', 'descartar'] as const;

export const POST: APIRoute = adminPost(async ({ request, db, email, cookies, url }) => {
  const form = await readForm(request);
  const list = parseListId(form?.get('lista'));
  const accion = form?.get('accion');
  if (!form || !list || typeof accion !== 'string' || !(ACTIONS as readonly string[]).includes(accion)) return problem(request, 400);
  const spec = LISTS[list];
  const idRaw = form.get('id');
  const id = parseItemId(idRaw);
  const needsId = ['guardar', 'subir', 'bajar', 'ocultar', 'mostrar', 'borrar'].includes(accion);
  if (needsId && !id) return problem(request, 400);
  // Con `i=<id>` la pantalla dibuja el aviso junto al ítem (el `#i-<id>` no llega al servidor)
  const back = (ok: string, anchor = '') => see(`/admin/textos/${spec.section}?ok=${ok}${anchor ? `&i=${anchor.slice(3)}` : ''}${anchor}`);

  const fields = Object.fromEntries(spec.fields.map((fl) => [fl.name, form.get(fl.name)]));
  let op: ListOp;
  switch (accion) {
    case 'agregar': {
      const token = form.get('form_token');
      if (!isFormToken(token)) return problem(request, 400);
      op = { op: 'add', fields, token };
      break;
    }
    case 'guardar': op = { op: 'update', id: id!, fields }; break;
    case 'subir': op = { op: 'move', id: id!, dir: -1 }; break;
    case 'bajar': op = { op: 'move', id: id!, dir: 1 }; break;
    case 'ocultar': op = { op: 'hide', id: id!, hidden: true }; break;
    case 'mostrar': op = { op: 'hide', id: id!, hidden: false }; break;
    case 'borrar': op = { op: 'remove', id: id! }; break;
    case 'descartar': return back((await discardText(db, email, spec.key)) ? 'descartado' : 'sin_cambios');
    default: op = { op: 'reset' };
  }
  const r = await editList(db, email, list, op);
  if (r.ok) {
    const ok = { agregar: 'agregado', guardar: 'guardado', subir: 'movido', bajar: 'movido', ocultar: 'oculto', mostrar: 'visible', borrar: 'borrado', original: 'original' }[accion]!;
    return back(ok, id && accion !== 'borrar' ? `#i-${id}` : '');
  }
  if (r.reason === 'invalid') {
    const prefix = accion === 'agregar' ? 'nuevo' : id!;
    setFlash(cookies, url, {
      form: spec.section,
      errors: Object.fromEntries(Object.entries(r.errors).map(([k, v]) => [`${prefix}.${k}`, v])),
      values: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [`${prefix}.${k}`, v])),
    });
    return see(`/admin/textos/${spec.section}#${accion === 'agregar' ? 'nuevo' : `i-${id}`}`);
  }
  const key = { notfound: 'noexiste', conflict: 'conflicto', duplicate: 'duplicado', limit: 'limite', unchanged: 'sin_cambios' }[r.reason];
  return back(key);
});
