// Utilidades de eventos: filtrado por fecha y formato en español rioplatense.
import type { EventData } from './schemas';

const TZ = 'America/Argentina/Buenos_Aires';

// Fecha de hoy (YYYY-MM-DD) en hora de Argentina
export function todayAR(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// Un evento sigue vigente durante todo su día
export function isUpcoming(event: Pick<EventData, 'date'>, now: Date = new Date()): boolean {
  return event.date >= todayAR(now);
}

// Solo eventos vigentes, del más próximo al más lejano
export function upcomingEvents<T extends Pick<EventData, 'date' | 'time'>>(events: T[], now: Date = new Date()): T[] {
  return events
    .filter((e) => isUpcoming(e, now))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

// "sábado 19 de diciembre de 2026"
export function formatEventDate(date: string): string {
  return new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`)).replace(',', '');
}

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
