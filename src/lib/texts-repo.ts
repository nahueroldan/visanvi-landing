// Repositorio de los textos editables. Igual que events-repo: cada mutación es UNA sentencia con CTE
// (cambio + audit_log + site_state.dirty), atómica aunque el driver sea HTTP. Consultas parametrizadas.
// Lo editado queda en `draft`; pasa a `published` recién al publicar (ver publish.ts).
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db';
import {
  defaultText, effectiveList, effectiveText, getField, LISTS, toItem, validateField, validateItemFields,
  type ListId, type ListItem, type TextRow,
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
  const hit = await db.query(
    `WITH hit AS (
       INSERT INTO site_texts (key, draft, has_draft, updated_by) VALUES ($1, to_jsonb($2::text), true, $3)
       ON CONFLICT (key) DO UPDATE SET draft = EXCLUDED.draft, has_draft = true, rev = site_texts.rev + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
       RETURNING key
     ), ${trail('$3', `'text_update'`, '$4')}`,
    [key, value, actor, JSON.stringify({ from: effectiveText(key, rows.get(key), 'draft'), to: value })],
  );
  return { ok: true, changed: hit.length > 0 };
}

/** "Volver al texto original": el borrador pasa a ser el texto de es.json. false si ya estaba así. */
export async function resetText(db: Db, actor: string, key: string): Promise<boolean> {
  if (!getField(key)) return false;
  const rows = await db.query(
    `WITH hit AS (
       UPDATE site_texts SET draft = NULL, has_draft = (published IS NOT NULL), rev = rev + 1, updated_at = now(), updated_by = $2
       WHERE key = $1 AND ((has_draft AND draft IS NOT NULL) OR (NOT has_draft AND published IS NOT NULL))
       RETURNING key
     ), ${trail('$2', `'text_reset'`, `jsonb_build_object('original', $3::text)`)}`,
    [key, actor, defaultText(key)],
  );
  return rows.length > 0;
}

/** Deshace el cambio sin publicar y vuelve a lo que está publicado. */
export async function discardText(db: Db, actor: string, key: string): Promise<boolean> {
  if (!getField(key) && key !== LISTS.clients.key && key !== LISTS.faq.key) return false;
  const rows = await db.query(
    `WITH hit AS (
       UPDATE site_texts SET draft = NULL, has_draft = false, rev = rev + 1, updated_at = now(), updated_by = $2
       WHERE key = $1 AND has_draft RETURNING key
     ), ${trail('$2', `'text_discard'`, 'NULL')}`,
    [key, actor],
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
        `WITH hit AS (
           UPDATE site_texts SET draft = NULL, has_draft = (published IS NOT NULL), rev = rev + 1, updated_at = now(), updated_by = $2
           WHERE key = $1 AND rev = $3 AND ((has_draft AND draft IS NOT NULL) OR (NOT has_draft AND published IS NOT NULL)) RETURNING key
         ), ${trail('$2', `'text_reset'`, `jsonb_build_object('list', $4::text)`)}`,
        [spec.key, actor, rev, id],
      );
      return hit.length > 0 ? { ok: true } : { ok: false, reason: 'unchanged' };
    }
  }
  if (tokenHash !== null && (await tokenUsed(db, tokenHash))) return { ok: false, reason: 'duplicate' };
  // Se guarda con la forma completa de cada ítem (incluye hidden y mock)
  const stored = items.map((it) => ({ ...it }));
  const hit = await db.query(
    `WITH claim AS (
       INSERT INTO form_tokens (token_hash) SELECT $6::text WHERE $6::text IS NOT NULL ON CONFLICT DO NOTHING RETURNING 1
     ), hit AS (
       INSERT INTO site_texts (key, draft, has_draft, updated_by) SELECT $1, $2::jsonb, true, $3 WHERE $6::text IS NULL OR EXISTS (SELECT 1 FROM claim)
       ON CONFLICT (key) DO UPDATE SET draft = EXCLUDED.draft, has_draft = true, rev = site_texts.rev + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
         WHERE site_texts.rev = $5
       RETURNING key
     ), ${trail('$3', '$4', '$7')}`,
    [spec.key, JSON.stringify(stored), actor, action, rev, tokenHash, JSON.stringify(detail)],
  );
  if (hit.length > 0) return { ok: true };
  // Sin fila: alguien editó la lista a la vez. Se libera el token para poder reintentar con el mismo formulario.
  if (tokenHash !== null) await db.query('DELETE FROM form_tokens WHERE token_hash = $1', [tokenHash]);
  return { ok: false, reason: 'conflict' };
}

async function tokenUsed(db: Db, hash: string): Promise<boolean> {
  return (await db.query('SELECT 1 FROM form_tokens WHERE token_hash = $1', [hash])).length > 0;
}

export { toItem };
