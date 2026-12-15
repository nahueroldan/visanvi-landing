import type { APIRoute } from 'astro';
import { z } from 'zod';
import { adminPost, readForm, see } from '../../../../lib/admin-http';
import { isFormToken } from '../../../../lib/event-form';
import { getField, parseSection } from '../../../../lib/editable-texts';
import { setFlash } from '../../../../lib/flash';
import { json, problem } from '../../../../lib/http';
import { getSiteState } from '../../../../lib/publish';
import { discardSection, loadTexts, saveSection } from '../../../../lib/texts-repo';

export const prerender = false;

// Textos de una sección. El middleware ya exigió sesión, Origin y rate limit. Solo se aceptan claves de la lista blanca.
//
// 1. `modo=guardar-seccion`, `seccion`, `form_token` (un solo uso) y, por cada texto, `v.<clave>` (el texto) y `rev.<clave>` (la
//    versión que se leyó). Todo o nada (saveSection). Con `Accept: application/json` (así lo usa el editor en línea, que guarda
//    solo cada texto) responde JSON sin redirigir: { ok: true, revs, dirty } o { ok: false, errors, conflict? }. Sin él, responde
//    con un redirect (formulario clásico, queda por compatibilidad).
// 2. `accion=descartar-seccion` y `seccion`: los textos sueltos de esa parte vuelven a lo publicado (o al original).
const sectionBody = z.object({
  seccion: z.string().refine((v) => parseSection(v) !== null),
  form_token: z.string().refine(isFormToken),
  entries: z.array(z.object({ key: z.string().refine((k) => getField(k) !== null), value: z.string().max(2000), rev: z.number().int().min(0) })).min(1).max(20),
});

/** La cookie del aviso tiene tope (4 KB): si lo escrito no entra, se conservan los textos con error y los demás se sueltan. */
const fitFlash = (values: Record<string, string>, errors: Record<string, string>): Record<string, string> =>
  Buffer.from(JSON.stringify({ errors, values })).toString('base64url').length > 3000 ? Object.fromEntries(Object.entries(values).filter(([k]) => k in errors)) : values;

const wantsJson = (request: Request) => (request.headers.get('accept') ?? '').includes('application/json');

export const POST: APIRoute = adminPost(async ({ request, db, email, cookies, url }) => {
  const form = await readForm(request);
  const asJson = wantsJson(request);
  if (form?.get('modo') === 'guardar-seccion') {
    const entries = [...form.keys()].filter((k) => k.startsWith('v.')).map((k) => {
      const key = k.slice(2);
      return { key, value: form.get(k), rev: /^\d{1,9}$/.test(String(form.get(`rev.${key}`))) ? Number(form.get(`rev.${key}`)) : NaN };
    });
    const body = sectionBody.safeParse({ seccion: form.get('seccion'), form_token: form.get('form_token'), entries });
    if (!body.success) return asJson ? json(400, { ok: false, error: 'bad_request', errors: {} }) : problem(request, 400);
    const section = parseSection(body.data.seccion)!;
    const r = await saveSection(db, email, body.data.entries, body.data.form_token);
    if (asJson) {
      if (r.ok || r.reason === 'duplicate') {
        // Lo guardado (o ya guardado por el mismo envío): las versiones nuevas de cada texto y si hay algo para publicar
        const rows = await loadTexts(db);
        const revs = Object.fromEntries(body.data.entries.map((e) => [e.key, rows.get(e.key)?.rev ?? 0]));
        return json(200, { ok: true, revs, dirty: !!(await getSiteState(db))?.dirty, saved: r.ok ? r.saved : [] });
      }
      if (r.reason === 'conflict') return json(409, { ok: false, errors: r.errors, conflict: r.latest });
      return json(400, { ok: false, errors: r.errors });
    }
    if (r.ok) return see(`/admin/textos/${section.id}?ok=${r.saved.length ? 'seccion' : 'sin_cambios'}`);
    if (r.reason === 'duplicate') return see(`/admin/textos/${section.id}?ok=repetido`);
    // Con errores no se guardó NADA: la pantalla vuelve al editor con el error junto a cada texto y lo escrito conservado.
    const values = Object.fromEntries(body.data.entries.map((e) => [e.key, e.value]));
    setFlash(cookies, url, { form: section.id, errors: r.errors, values: fitFlash(values, r.errors) });
    return see(`/admin/textos/${section.id}`);
  }
  if (form?.get('accion') === 'descartar-seccion') {
    const section = parseSection(form.get('seccion'));
    if (!section) return problem(request, 400);
    return see(`/admin/textos/${section.id}?ok=${(await discardSection(db, email, section.id)) ? 'parte_descartada' : 'sin_cambios'}`);
  }
  return asJson ? json(400, { ok: false, error: 'bad_request', errors: {} }) : problem(request, 400);
});
