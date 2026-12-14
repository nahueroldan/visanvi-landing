// Datos de la vista previa (/admin/vista-previa): la home con TODO lo guardado, incluidos los borradores.
import type { Db } from './db';
import { toEvent, toGalleryItem } from './content-source';
import { applyTextOverrides, draftSections, effectiveRows, type SectionId } from './editable-texts';
import { listEvents } from './events-repo';
import { upcomingEvents } from './events';
import { listMedia } from './media-repo';
import { getSiteState, type SiteState } from './publish';
import type { EventData, GalleryItemData, SiteData } from './schemas';
import { loadTexts } from './texts-repo';
import { visibleFaq, visibleItems } from './visibility';

export interface PreviewData {
  site: SiteData;
  events: EventData[];
  gallery: GalleryItemData[];
  testimonials: SiteData['clients']['items'];
  faq: SiteData['faq']['items'];
  marks: { draftSections: SectionId[]; draftEvents: string[]; draftMedia: string[] };
  state: SiteState;
}

/**
 * `baseSite` son los datos del sitio del build (es.json más lo publicado en ese momento): se les superponen los textos
 * en borrador (o los publicados, donde no hay borrador) y lo no tocado vuelve al original. `hide` es lo mismo que
 * aplica el sitio público: en producción no se ve material de ejemplo ni respuestas pendientes.
 */
export async function loadPreview(db: Db, baseSite: SiteData, hide: boolean, now = new Date()): Promise<PreviewData> {
  const texts = await loadTexts(db);
  const site = applyTextOverrides(baseSite, effectiveRows(texts.values(), 'draft'), (m) => console.warn(m));
  const eventRows = await listEvents(db, 'active');
  const eventPairs = eventRows.map((r) => ({ row: r, data: toEvent(r as unknown as Record<string, unknown>) })).filter((p): p is { row: typeof p.row; data: EventData } => p.data !== null);
  const events = visibleItems(upcomingEvents(eventPairs.map((p) => p.data), now), hide);
  const mediaRows = await listMedia(db, 'active');
  const mediaPairs = mediaRows.map((r) => ({ row: r, data: toGalleryItem({ ...r, order: r.sort_order }) })).filter((p): p is { row: typeof p.row; data: GalleryItemData } => p.data !== null);
  const gallery = visibleItems(mediaPairs.map((p) => p.data), hide).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return {
    site,
    events,
    gallery,
    testimonials: visibleItems(site.clients.items, hide),
    faq: visibleFaq(site.faq.items, hide),
    marks: {
      draftSections: draftSections(texts.values()),
      draftEvents: eventPairs.filter((p) => p.row.status === 'draft').map((p) => p.data.id),
      draftMedia: mediaPairs.filter((p) => p.row.status === 'draft').map((p) => p.data.id),
    },
    state: await getSiteState(db),
  };
}
