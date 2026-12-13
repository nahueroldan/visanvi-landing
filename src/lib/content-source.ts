// Origen de los datos de las colecciones `events` y `gallery`:
// - con DATABASE_URL_RO: lee las vistas públicas (solo lo publicado);
// - sin ella: devuelve null y el loader usa los JSON de src/content/data/ (fixtures);
// - con VERCEL_ENV=production y sin base: error (nunca publicar fixtures por accidente).
import { getDb, type Db } from './db';
import { dbEventSchema, dbMediaSchema, type EventData, type GalleryItemData } from './schemas';

type Env = Record<string, string | undefined>;
type Row = Record<string, unknown>;
type Warn = (msg: string) => void;
type Options = { env: Env; db?: Db | null; warn?: Warn };

async function resolveDb({ env, db }: Options): Promise<Db | null> {
  if (db !== undefined) return db;
  const real = await getDb('ro', env);
  if (!real && env.VERCEL_ENV === 'production') {
    throw new Error('VERCEL_ENV=production sin DATABASE_URL_RO: no se publican los datos de ejemplo. Definí la variable en Vercel.');
  }
  return real;
}

const nullToUndef = <T>(v: T | null | undefined) => v ?? undefined;

// Fila de v_public_events -> forma de la colección `events` (sin cambios para las páginas)
export function toEvent(row: Row): EventData | null {
  const r = dbEventSchema.omit({ status: true }).safeParse(row);
  if (!r.success) return null;
  const e = r.data;
  return {
    id: e.id, type: e.type, title: e.title, subtitle: nullToUndef(e.subtitle), date: e.date, time: e.start_time,
    place: e.place, description: nullToUndef(e.description), cta: nullToUndef(e.cta),
    whatsappMessage: nullToUndef(e.whatsapp_message), mock: false,
  };
}

// Fila de v_public_media -> forma de la colección `gallery`
export function toGalleryItem(row: Row): GalleryItemData | null {
  const r = dbMediaSchema.safeParse({ status: 'published', ...row });
  if (!r.success) return null;
  const m = r.data;
  return {
    id: m.id, type: m.type, category: m.category, src: m.src, thumb: nullToUndef(m.thumb_src), poster: nullToUndef(m.poster),
    width: nullToUndef(m.width), height: nullToUndef(m.height), alt: m.alt_es, caption: nullToUndef(m.caption), order: m.order, mock: false,
  };
}

async function fetchPublished<T extends { id: string }>(
  view: string, orderBy: string, convert: (row: Row) => T | null, opts: Options,
): Promise<T[] | null> {
  const db = await resolveDb(opts);
  if (!db) return null;
  const warn = opts.warn ?? console.warn;
  const rows = await db.query<Row>(`SELECT * FROM ${view} ORDER BY ${orderBy}`);
  const out: T[] = [];
  for (const row of rows) {
    const item = convert(row);
    if (item) out.push(item);
    else warn(`[content] ${view}: fila "${String(row.id)}" inválida, se descarta`);
  }
  return out;
}

/** null = no hay base configurada: usar fixtures. */
export const fetchPublishedEvents = (opts: Options) =>
  fetchPublished('v_public_events', 'date, start_time, id', toEvent, opts);

export const fetchPublishedGallery = (opts: Options) =>
  fetchPublished('v_public_media', 'sort_order, id', (row) => toGalleryItem({ ...row, order: row.sort_order }), opts);
