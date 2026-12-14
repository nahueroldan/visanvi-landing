// Loader de la colección `site`: lee es.json y le superpone los textos PUBLICADOS en la base (vista v_public_texts).
// Sin DATABASE_URL_RO (CI, desarrollo, previews) no se abre ninguna conexión y queda es.json tal cual.
// Un valor inválido se ignora con aviso y queda el original (applyTextOverrides); si la base falla, falla el build.
import type { Loader } from 'astro/loaders';
import { getDb, type Db } from './db';
import { applyTextOverrides, type OverlayRow } from './editable-texts';
import type { SiteData } from './schemas';

type Env = Record<string, string | undefined>;

/** null = no hay base configurada. */
export async function fetchPublishedTexts(opts: { env: Env; db?: Db | null }): Promise<OverlayRow[] | null> {
  const db = opts.db !== undefined ? opts.db : await getDb('ro', opts.env);
  if (!db) return null;
  try {
    return await db.query<OverlayRow>('SELECT key, value FROM v_public_texts ORDER BY key');
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === '42501') throw new Error('El rol de solo lectura (DATABASE_URL_RO) no tiene permiso sobre v_public_texts: corré `GRANT SELECT ON v_public_texts TO <rol>;` (docs/operacion.md).');
    if (code === '42P01') throw new Error('Falta la migración 004_site_texts: corré `npm run db:migrate` antes de construir el sitio.');
    throw e;
  }
}

/** Envuelve el loader base (glob de es.json): después de cargarlo aplica los textos publicados. */
export function siteWithTexts(base: Loader, env: () => Env): Loader {
  return {
    name: 'site-with-texts',
    async load(ctx) {
      // Siempre se relee es.json: el store persistido podría traer textos de un build anterior
      ctx.store.clear();
      await base.load(ctx);
      const rows = await fetchPublishedTexts({ env: env() });
      const entry = ctx.store.get('es');
      if (!rows || rows.length === 0 || !entry) return;
      const merged = applyTextOverrides(entry.data as SiteData, rows, (m) => ctx.logger.warn(m));
      const data = await ctx.parseData({ id: 'es', data: merged });
      ctx.store.set({ id: 'es', data, digest: ctx.generateDigest(JSON.stringify(data)) });
    },
  };
}
