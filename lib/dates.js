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
