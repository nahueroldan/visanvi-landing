// Repositorio de los textos editables. Igual que events-repo: cada mutación es UNA sentencia con CTE
// (cambio + audit_log + site_state.dirty), atómica aunque el driver sea HTTP. Consultas parametrizadas.
// Lo editado queda en `draft`; pasa a `published` recién al publicar (ver publish.ts).
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db';
import {
  effectiveList, effectiveText, fieldsOf, getField, LISTS, toItem, validateField, validateItemFields,
  type ListId, type ListItem, type SectionId, type TextRow,
} from './editable-texts';

const trail = (actorP: string, actionP: string, detailP: string) => `
  a AS (INSERT INTO audit_log (actor, action, entity, entity_id, detail) SELECT ${actorP}, ${actionP}, 'site_text', key, ${detailP}::jsonb FROM hit),
  s AS (UPDATE site_state SET dirty = true, last_change_at = now() WHERE id = 1 AND EXISTS (SELECT 1 FROM hit))
  SELECT key FROM hit`;

export async function loadTexts(db: Db): Promise<Map<string, TextRow>> {
  const rows = await db.query<TextRow>('SELECT key, published, draft, has_draft, rev FROM site_texts');
  return new Map(rows.map((r) => [r.key, r]));
}

export type SaveResult = { ok: true; changed: boolean } | { ok: false; error: string };

const plain = (v: string) => v.replaceAll(' ', ' ');
/** Calza la frase destacada dentro del título ignorando U+00A0 vs espacio. null si no está. */
export function alignHighlight(title: string, highlight: string): { title: string; highlight: string } | null {
  const at = plain(title).indexOf(plain(highlight));
  if (at < 0) return null;
  return { title: title.slice(0, at) + highlight + title.slice(at + highlight.length), highlight: title.slice(at, at + highlight.length) };
}

/** Guarda el texto como borrador. Falla con un mensaje amable si no cumple las reglas o la clave no es editable. */
export async function saveText(db: Db, actor: string, key: string, raw: unknown): Promise<SaveResult> {
  const field = getField(key);
  if (!field) return { ok: false, error: 'Ese texto no se puede editar desde el panel.' };
  const r = validateField(field, raw);
  if (!r.ok) return r;
  const rows = await loadTexts(db);
  if (effectiveText(key, rows.get(key), 'draft') === r.value) return { ok: true, changed: false };
  // El título y la frase destacada van juntos: la frase tiene que estar dentro del título. Se compara sin distinguir el
  // espacio de no separar (U+00A0, que el original usa para que "a mano" no se parta) de un espacio común, y se guarda
  // la forma que calza exacta con la otra clave (el esquema del sitio compara caracter por caracter).
  let value = r.value;
  if (key === 'hero.title' || key === 'hero.highlight') {
    const title = key === 'hero.title' ? r.value : effectiveText('hero.title', rows.get('hero.title'), 'draft');
    const hi = key === 'hero.highlight' ? r.value : effectiveText('hero.highlight', rows.get('hero.highlight'), 'draft');
    const aligned = alignHighlight(title, hi);
    if (!aligned) {
      return { ok: false, error: key === 'hero.title'
        ? `El título tiene que incluir la frase destacada "${hi}". Si querés cambiarla, editá primero la frase destacada.`
        : `La frase destacada tiene que estar escrita igual dentro del título ("${title}").` };
    }
    value = key === 'hero.title' ? aligned.title : aligned.highlight;
    if (effectiveText(key, rows.get(key), 'draft') === value) return { ok: true, changed: false };
  }
  // En el par título/frase, la escritura solo vale si la otra clave no cambió desde que se leyó (control de rev): dos guardados
  // simultáneos no pueden dejar un par incoherente. Además, publicar revisa el par en la misma sentencia que promueve.
  const other = key === 'hero.title' ? 'hero.highlight' : key === 'hero.highlight' ? 'hero.title' : null;
  const hit = await db.query(
    `WITH hit AS (
       INSERT INTO site_texts (key, draft, has_draft, updated_by)
       SELECT $1, to_jsonb($2::text), true, $3
       WHERE $5::text IS NULL OR COALESCE((SELECT rev FROM site_texts WHERE key = $5), 0) = $6::int
       ON CONFLICT (key) DO UPDATE SET draft = EXCLUDED.draft, has_draft = true, rev = site_texts.rev + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
       RETURNING key
     ), ${trail('$3', `'text_update'`, '$4')}`,
    [key, value, actor, JSON.stringify({ from: effectiveText(key, rows.get(key), 'draft'), to: value }), other, other ? (rows.get(other)?.rev ?? 0) : 0],
  );
  if (hit.length === 0) return { ok: false, error: 'Otra persona cambió el título o la frase destacada mientras editabas. Recargá la página y probá de nuevo.' };
  return { ok: true, changed: true };
}

export type PairResult = { ok: true; changed: boolean } | { ok: false; errors: { title?: string; highlight?: string } };

/**
 * Guarda el título de la portada y la palabra en verde JUNTOS (una sola pantalla): cada uno se valida, la palabra tiene que estar
 * dentro del título y las dos escrituras van en UNA sentencia que solo vale si ninguna de las dos filas cambió desde que se leyó.
 */
export async function savePair(db: Db, actor: string, rawTitle: unknown, rawHighlight: unknown): Promise<PairResult> {
  const tf = getField('hero.title')!;
  const hf = getField('hero.highlight')!;
  const t = validateField(tf, rawTitle);
  const h = validateField(hf, rawHighlight);
  if (!t.ok || !h.ok) return { ok: false, errors: { ...(t.ok ? {} : { title: t.error }), ...(h.ok ? {} : { highlight: h.error }) } };
  const aligned = alignHighlight(t.value, h.value);
  if (!aligned) return { ok: false, errors: { highlight: `La palabra en verde tiene que estar escrita igual dentro del título ("${t.value}"). Corregí el título o la palabra.` } };
  const rows = await loadTexts(db);
  const now = { title: effectiveText('hero.title', rows.get('hero.title'), 'draft'), highlight: effectiveText('hero.highlight', rows.get('hero.highlight'), 'draft') };
  const writes = [
    ...(aligned.title !== now.title ? [{ key: 'hero.title', value: aligned.title }] : []),
    ...(aligned.highlight !== now.highlight ? [{ key: 'hero.highlight', value: aligned.highlight }] : []),
  ];
  if (writes.length === 0) return { ok: true, changed: false };
  const hit = await db.query(
    `WITH hit AS (
       INSERT INTO site_texts (key, draft, has_draft, updated_by)
       SELECT k, to_jsonb(v), true, $3 FROM unnest($1::text[], $2::text[]) AS w(k, v)
       WHERE COALESCE((SELECT rev FROM site_texts WHERE key = 'hero.title'), 0) = $5::int
         AND COALESCE((SELECT rev FROM site_texts WHERE key = 'hero.highlight'), 0) = $6::int
       ON CONFLICT (key) DO UPDATE SET draft = EXCLUDED.draft, has_draft = true, rev = site_texts.rev + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
       RETURNING key
     ), ${trail('$3', `'text_update'`, '$4')}`,
    [writes.map((w) => w.key), writes.map((w) => w.value), actor, JSON.stringify({ from: now, to: { title: aligned.title, highlight: aligned.highlight } }), rows.get('hero.title')?.rev ?? 0, rows.get('hero.highlight')?.rev ?? 0],
  );
  if (hit.length === 0) return { ok: false, errors: { title: 'Otra persona cambió el título mientras editabas. Recargá la página y probá de nuevo.' } };
  return { ok: true, changed: true };
}

export interface SectionEntry { key: string; value: unknown; rev: number }
export type SectionResult =
  | { ok: true; saved: string[] }
  | { ok: false; reason: 'invalid'; errors: Record<string, string> }
  | { ok: false; reason: 'conflict'; errors: Record<string, string>; latest: Record<string, { value: string; rev: number }> }
  | { ok: false; reason: 'duplicate' };

/** Lo último que hay guardado de esos textos (con el par título / palabra en verde junto): para que el editor pueda traerlo. */
function latestOf(rows: Map<string, TextRow>, keys: Iterable<string>): Record<string, { value: string; rev: number }> {
  const out: Record<string, { value: string; rev: number }> = {};
  for (const k of keys) for (const x of keysOf(k)) out[x] = { value: effectiveText(x, rows.get(x), 'draft'), rev: rows.get(x)?.rev ?? 0 };
  return out;
}

const CONFLICT = 'Otra persona cambió este texto mientras editabas. Mirá lo último que hay y volvé a hacer tu cambio.';

/**
 * Guarda VARIOS textos de una sección a la vez (editor en línea). Todo o nada: se valida cada texto (largo, caracteres, HTML,
 * par título/palabra en verde) y se compara su `rev` con el de la base; si alguno falla no se guarda NINGUNO y se devuelve el
 * error de cada texto. Si todo está bien, un token de un solo uso y las escrituras (con su auditoría y `dirty`) van en UNA
 * sentencia: o entra todo o no entra nada, aunque el driver sea HTTP.
 */
export async function saveSection(db: Db, actor: string, entries: SectionEntry[], token: string): Promise<SectionResult> {
  const hash = createHash('sha256').update(`section:${token}`).digest('hex');
  // El mismo envío otra vez (doble toque, recarga): ya se guardó, y comparar versiones lo tomaría por un conflicto
  if (await tokenUsed(db, hash)) return { ok: false, reason: 'duplicate' };
  const rows = await loadTexts(db);
  const errors: Record<string, string> = {};
  const clean = new Map<string, string>();
  for (const e of entries) {
    const field = getField(e.key);
    if (!field) { errors[e.key] = 'Ese texto no se puede editar desde el panel.'; continue; }
    const r = validateField(field, e.value);
    if (r.ok) clean.set(e.key, r.value); else errors[e.key] = r.error;
  }
  // Título y palabra en verde: juntos, y la palabra tiene que estar dentro del título (se guarda la forma que calza exacta)
  const touchesPair = PAIR_KEYS.some((k) => clean.has(k) || k in errors);
  if (touchesPair && !PAIR_KEYS.some((k) => k in errors)) {
    const title = clean.get('hero.title') ?? effectiveText('hero.title', rows.get('hero.title'), 'draft');
    const hi = clean.get('hero.highlight') ?? effectiveText('hero.highlight', rows.get('hero.highlight'), 'draft');
    const aligned = alignHighlight(title, hi);
    if (!aligned) errors['hero.highlight'] = `La palabra en verde tiene que estar escrita igual dentro del título ("${title}"). Corregí el título o la palabra.`;
    else { clean.set('hero.title', aligned.title); clean.set('hero.highlight', aligned.highlight); }
  }
  // Control de concurrencia: lo que se leyó al abrir la pantalla tiene que seguir igual (los dos del par, si se toca uno)
  const revs = new Map(entries.map((e) => [e.key, e.rev]));
  const checked = new Set<string>([...clean.keys(), ...(touchesPair ? PAIR_KEYS : [])]);
  for (const k of checked) {
    const asked = revs.get(k);
    if (errors[k]) continue;
    // Del par se necesita la versión de los dos: sin ella no se puede saber si el otro cambió
    if (asked === undefined) errors[k] = 'Faltan datos de este texto. Recargá la página y volvé a escribirlo.';
    // Reintento tras un corte de internet: la versión cambió porque el primer envío SÍ llegó, y el texto guardado es igual al enviado
    else if ((rows.get(k)?.rev ?? 0) !== asked && clean.get(k) !== effectiveText(k, rows.get(k), 'draft')) errors[k] = CONFLICT;
  }
  const conflicts = Object.keys(errors).filter((k) => errors[k] === CONFLICT);
  if (Object.keys(errors).length) {
    return conflicts.length ? { ok: false, reason: 'conflict', errors, latest: latestOf(rows, conflicts) } : { ok: false, reason: 'invalid', errors };
  }

  const writes = [...clean].filter(([k, v]) => v !== effectiveText(k, rows.get(k), 'draft'));
  if (writes.length === 0) return { ok: true, saved: [] };
  // Solo se compara la versión de los textos que siguen en la que se leyó (los iguales a lo enviado no hace falta)
  const checkKeys = [...checked].filter((k) => (rows.get(k)?.rev ?? 0) === revs.get(k));
  const res = await db.query<{ hit: number | string; claimed: number | string }>(
    `WITH claim AS (
       INSERT INTO form_tokens (token_hash) VALUES ($1) ON CONFLICT DO NOTHING RETURNING 1
     ), w AS (
       SELECT k, v, f FROM unnest($2::text[], $3::text[], $4::text[]) AS w(k, v, f)
     ), good AS (
       SELECT EXISTS (SELECT 1 FROM claim)
         AND NOT EXISTS (SELECT 1 FROM unnest($5::text[], $6::int[]) AS c(k, r) WHERE COALESCE((SELECT rev FROM site_texts WHERE key = c.k), 0) <> c.r) AS ok
     ), hit AS (
       INSERT INTO site_texts (key, draft, has_draft, updated_by)
       SELECT k, to_jsonb(v), true, $7 FROM w WHERE (SELECT ok FROM good)
       ON CONFLICT (key) DO UPDATE SET draft = EXCLUDED.draft, has_draft = true, rev = site_texts.rev + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
       RETURNING key
     ), a AS (
       INSERT INTO audit_log (actor, action, entity, entity_id, detail)
       SELECT $7, 'text_update', 'site_text', w.k, jsonb_build_object('from', w.f, 'to', w.v) FROM w WHERE w.k IN (SELECT key FROM hit)
     ), s AS (UPDATE site_state SET dirty = true, last_change_at = now() WHERE id = 1 AND EXISTS (SELECT 1 FROM hit))
     SELECT (SELECT count(*) FROM hit) AS hit, (SELECT count(*) FROM claim) AS claimed`,
    [hash, writes.map(([k]) => k), writes.map(([, v]) => v), writes.map(([k]) => effectiveText(k, rows.get(k), 'draft')),
      checkKeys, checkKeys.map((k) => revs.get(k) ?? rows.get(k)?.rev ?? 0), actor],
  );
  if (Number(res[0]?.hit) > 0) return { ok: true, saved: writes.map(([k]) => k) };
  if (Number(res[0]?.claimed) === 0) return { ok: false, reason: 'duplicate' }; // el mismo envío ya se había procesado
  await db.query('DELETE FROM form_tokens WHERE token_hash = $1', [hash]); // el token era nuestro: se libera para reintentar
  const fresh = await loadTexts(db);
  const clashed = checkKeys.filter((k) => clean.has(k));
  return { ok: false, reason: 'conflict', errors: Object.fromEntries(clashed.map((k) => [k, CONFLICT])), latest: latestOf(fresh, clashed) };
}

/** El título y la frase destacada se restablecen y se deshacen juntos: cada uno solo tiene sentido con el otro. */
const PAIR_KEYS = ['hero.title', 'hero.highlight'];
const keysOf = (key: string) => (PAIR_KEYS.includes(key) ? PAIR_KEYS : [key]);

/** Contenido que había antes del cambio (borrador si lo hay, si no lo publicado): queda en la auditoría para poder recuperarlo. */
const OLD = `old AS (SELECT key, CASE WHEN has_draft THEN draft ELSE published END AS v FROM site_texts WHERE key = ANY($1::text[]))`;
const BEFORE = `(SELECT v FROM old o WHERE o.key = hit.key)`;

/** "Volver al texto original": el borrador pasa a ser el texto de es.json (título y frase, juntos). false si ya estaba así. */
export async function resetText(db: Db, actor: string, key: string): Promise<boolean> {
  if (!getField(key)) return false;
  const rows = await db.query(
    `WITH ${OLD}, hit AS (
       UPDATE site_texts SET draft = NULL, has_draft = (published IS NOT NULL), rev = rev + 1, updated_at = now(), updated_by = $2
       WHERE key = ANY($1::text[]) AND ((has_draft AND draft IS NOT NULL) OR (NOT has_draft AND published IS NOT NULL))
       RETURNING key
     ), ${trail('$2', `'text_reset'`, `jsonb_build_object('before', ${BEFORE})`)}`,
    [keysOf(key), actor],
  );
  return rows.length > 0;
}

/** Deshace el cambio sin publicar y vuelve a lo que está publicado (título y frase, juntos). */
export async function discardText(db: Db, actor: string, key: string): Promise<boolean> {
  if (!getField(key) && key !== LISTS.clients.key && key !== LISTS.faq.key) return false;
  return discardKeys(db, actor, keysOf(key));
}

/** "Volver a como está en la página": los textos sueltos de una sección vuelven a lo publicado (o al original), en una sola sentencia. */
export async function discardSection(db: Db, actor: string, section: string): Promise<boolean> {
  return discardKeys(db, actor, fieldsOf(section as SectionId).map((f) => f.key));
}

async function discardKeys(db: Db, actor: string, keys: string[]): Promise<boolean> {
  const rows = await db.query(
    `WITH ${OLD}, hit AS (
       UPDATE site_texts SET draft = NULL, has_draft = false, rev = rev + 1, updated_at = now(), updated_by = $2
       WHERE key = ANY($1::text[]) AND has_draft RETURNING key
     ), ${trail('$2', `'text_discard'`, `jsonb_build_object('before', ${BEFORE})`)}`,
    [keys, actor],
  );
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// Listas (testimonios y preguntas frecuentes)
// ---------------------------------------------------------------------------
export type ListOp =
  | { op: 'add'; fields: Record<string, unknown>; token?: string }
  | { op: 'update'; id: string; fields: Record<string, unknown> }
  | { op: 'move'; id: string; dir: -1 | 1 }
  | { op: 'hide'; id: string; hidden: boolean }
  | { op: 'remove'; id: string }
  | { op: 'reset' };
export type ListResult =
  | { ok: true }
  | { ok: false; reason: 'invalid'; errors: Record<string, string>; values: Record<string, string> }
  | { ok: false; reason: 'notfound' | 'conflict' | 'duplicate' | 'limit' | 'unchanged' };

export const newItemId = (): string => randomBytes(5).toString('hex');

/**
 * Aplica una operación a la lista. Calcula la lista nueva a partir del borrador actual y la escribe solo si nadie la
 * tocó mientras tanto (`rev`): si dos personas editan a la vez, la segunda recibe `conflict` y vuelve a cargar.
 */
export async function editList(db: Db, actor: string, id: ListId, op: ListOp): Promise<ListResult> {
  const spec = LISTS[id];
  const row = (await loadTexts(db)).get(spec.key);
  const rev = row?.rev ?? 0;
  let items = effectiveList(id, row, 'draft');
  let action: string;
  let detail: Record<string, unknown> = {};
  let tokenHash: string | null = null;

  const at = 'id' in op ? items.findIndex((i) => i.id === op.id) : -1;
  switch (op.op) {
    case 'add': {
      if (items.length >= spec.maxItems) return { ok: false, reason: 'limit' };
      const v = validateItemFields(spec, op.fields);
      if (!v.ok) return { ok: false, reason: 'invalid', errors: v.errors, values: v.values };
      const item: ListItem = { id: newItemId(), hidden: false, mock: false, ...v.value };
      items = [...items, item];
      action = 'text_item_add'; detail = { list: id, item: v.value };
      if (op.token !== undefined) tokenHash = createHash('sha256').update(op.token).digest('hex');
      break;
    }
    case 'update': {
      if (at < 0) return { ok: false, reason: 'notfound' };
      const v = validateItemFields(spec, op.fields);
      if (!v.ok) return { ok: false, reason: 'invalid', errors: v.errors, values: v.values };
      const before = items[at]!;
      if (spec.fields.every((fl) => before[fl.name] === v.value[fl.name])) return { ok: false, reason: 'unchanged' };
      items = items.map((it, i) => (i === at ? { ...it, ...v.value, mock: false } : it));
      action = 'text_item_update'; detail = { list: id, id: op.id, item: v.value };
      break;
    }
    case 'move': {
      const to = at + op.dir;
      if (at < 0) return { ok: false, reason: 'notfound' };
      if (to < 0 || to >= items.length) return { ok: false, reason: 'unchanged' };
      items = [...items];
      [items[at], items[to]] = [items[to]!, items[at]!];
      action = 'text_item_move'; detail = { list: id, id: op.id, dir: op.dir };
      break;
    }
    case 'hide': {
      if (at < 0) return { ok: false, reason: 'notfound' };
      if (items[at]!.hidden === op.hidden) return { ok: false, reason: 'unchanged' };
      items = items.map((it, i) => (i === at ? { ...it, hidden: op.hidden } : it));
      action = 'text_item_hide'; detail = { list: id, id: op.id, hidden: op.hidden };
      break;
    }
    case 'remove': {
      if (at < 0) return { ok: false, reason: 'notfound' };
      // El contenido queda en el registro de auditoría: así se puede recuperar (docs/operacion.md)
      const { hidden: _h, mock: _m, ...content } = items[at]!;
      items = items.filter((_, i) => i !== at);
      action = 'text_item_remove'; detail = { list: id, item: content };
      break;
    }
    case 'reset': {
      const hit = await db.query(
        `WITH ${OLD}, hit AS (
           UPDATE site_texts SET draft = NULL, has_draft = (published IS NOT NULL), rev = rev + 1, updated_at = now(), updated_by = $2
           WHERE key = ANY($1::text[]) AND rev = $3 AND ((has_draft AND draft IS NOT NULL) OR (NOT has_draft AND published IS NOT NULL)) RETURNING key
         ), ${trail('$2', `'text_reset'`, `jsonb_build_object('list', $4::text, 'before', ${BEFORE})`)}`,
        [[spec.key], actor, rev, id],
      );
      return hit.length > 0 ? { ok: true } : { ok: false, reason: 'unchanged' };
    }
  }
  if (tokenHash !== null && (await tokenUsed(db, tokenHash))) return { ok: false, reason: 'duplicate' };
  // Se guarda con la forma completa de cada ítem (incluye hidden y mock)
  const stored = items.map((it) => ({ ...it }));
  // La respuesta dice cuántas filas escribió y si ESTA sentencia reclamó el token: distingue "ya se había enviado" (el token era de
  // otro envío, no se toca) de "alguien editó la lista a la vez" (el token es nuestro y se libera para reintentar).
  const res = await db.query<{ hit: number | string; claimed: number | string }>(
    `WITH claim AS (
       INSERT INTO form_tokens (token_hash) SELECT $6::text WHERE $6::text IS NOT NULL ON CONFLICT DO NOTHING RETURNING 1
     ), hit AS (
       INSERT INTO site_texts (key, draft, has_draft, updated_by) SELECT $1, $2::jsonb, true, $3 WHERE $6::text IS NULL OR EXISTS (SELECT 1 FROM claim)
       ON CONFLICT (key) DO UPDATE SET draft = EXCLUDED.draft, has_draft = true, rev = site_texts.rev + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
         WHERE site_texts.rev = $5
       RETURNING key
     ), a AS (INSERT INTO audit_log (actor, action, entity, entity_id, detail) SELECT $3, $4, 'site_text', key, $7::jsonb FROM hit),
     s AS (UPDATE site_state SET dirty = true, last_change_at = now() WHERE id = 1 AND EXISTS (SELECT 1 FROM hit))
     SELECT (SELECT count(*) FROM hit) AS hit, (SELECT count(*) FROM claim) AS claimed`,
    [spec.key, JSON.stringify(stored), actor, action, rev, tokenHash, JSON.stringify(detail)],
  );
  if (Number(res[0]?.hit) > 0) return { ok: true };
  if (tokenHash !== null) {
    if (Number(res[0]?.claimed) === 0) return { ok: false, reason: 'duplicate' }; // otro envío con el mismo token ganó
    await db.query('DELETE FROM form_tokens WHERE token_hash = $1', [tokenHash]);
  }
  return { ok: false, reason: 'conflict' };
}

async function tokenUsed(db: Db, hash: string): Promise<boolean> {
  return (await db.query('SELECT 1 FROM form_tokens WHERE token_hash = $1', [hash])).length > 0;
}

export { toItem };
