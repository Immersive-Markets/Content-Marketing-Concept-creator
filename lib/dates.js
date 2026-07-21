/** lib/dates.js — Datums-Helfer für den Contentplan. */

export function nextMonday(from = new Date()) {
  const date = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const day = date.getUTCDay();
  const delta = day === 0 ? 1 : 8 - day;
  date.setUTCDate(date.getUTCDate() + delta);
  return date;
}

export function addDays(date, days) {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

const DAY_SHORT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

/** "2026-08-03" → "Mo 03.08." */
export function formatDayShort(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  return `${DAY_SHORT[date.getUTCDay()]} ${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
}

/** ISO-8601-Kalenderwoche zu einem ISO-Datum. */
export function isoWeek(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  // Donnerstag derselben Woche bestimmt Jahr und KW (ISO 8601).
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date - yearStart) / 86_400_000 + 1) / 7);
}

/** "2026-08-03" → "03.08.2026" */
export function formatDateDe(iso) {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}
