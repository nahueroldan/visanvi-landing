// Qué material de ejemplo se oculta en el sitio público. Funciones puras: la fuente de datos (loader o JSON) no cambia.
// En producción (VERCEL_ENV=production) o con HIDE_MOCKS=1 no se muestra nada marcado como ejemplo ni las respuestas
// de FAQ pendientes de revisar; en desarrollo, preview y CI se siguen viendo para poder trabajar el diseño.
export type Env = Record<string, string | undefined>;

// Marca que dejamos al inicio de las respuestas de FAQ que todavía no revisó nadie
export const PENDING_MARK = '[Editar]';

export function hideMocks(env: Env): boolean {
  return env.HIDE_MOCKS === '1' || env.VERCEL_ENV === 'production';
}

// Eventos, ítems de galería y testimonios: fuera los que tengan `mock: true`
export function visibleItems<T extends { mock?: boolean }>(items: T[], hide: boolean): T[] {
  return hide ? items.filter((i) => !i.mock) : items;
}

export const isPendingText = (text: string) => text.trimStart().startsWith(PENDING_MARK);

// FAQ: fuera las respuestas cuyo texto empieza con [Editar]
export function visibleFaq<T extends { a: string }>(items: T[], hide: boolean): T[] {
  return hide ? items.filter((f) => !isPendingText(f.a)) : items;
}
