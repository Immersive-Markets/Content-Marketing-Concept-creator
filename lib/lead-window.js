/**
 * lib/lead-window.js — ein Zeitfenster pro Lauf, eine Quelle der Wahrheit.
 *
 * Der Brief nennt ein Datum, bis zu dem die Landingpage abrufbar ist. Dieses
 * Datum steht gedruckt auf Papier und ist danach nicht mehr korrigierbar — es
 * MUSS also identisch auf der Landingpage stehen. Weil landing.js und brief.js
 * zu unterschiedlichen Zeitpunkten (und einzeln) laufen können, wird das
 * Fenster einmal je Lauf persistiert statt zweimal berechnet.
 */

import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./io.js";
import { addDays, isoDate, formatDateDe } from "./dates.js";

/** Abrufdauer der Landingpage ab Erstellung der Assets. */
export const LEAD_WINDOW_DAYS = 35;

const file = (outDir) => path.join(outDir, "lead-window.json");

function build() {
  const heute = new Date();
  const erstellt = isoDate(heute);
  const gueltig = isoDate(addDays(heute, LEAD_WINDOW_DAYS));
  return {
    erstellt_am: erstellt,
    gueltig_bis: gueltig,
    tage: LEAD_WINDOW_DAYS,
    gueltig_bis_de: formatDateDe(gueltig),
  };
}

/** Setzt das Fenster neu — von render.js zu Beginn eines Rendering-Laufs. */
export function writeLeadWindow(outDir) {
  const window = build();
  writeJson(file(outDir), window);
  return window;
}

/** Liest das Fenster; legt es an, falls ein Schritt einzeln aufgerufen wird. */
export function readLeadWindow(outDir) {
  const target = file(outDir);
  if (!fs.existsSync(target)) return writeLeadWindow(outDir);
  const stored = readJson(target);
  // Ältere Läufe ohne formatiertes Datum nachziehen.
  return { ...stored, gueltig_bis_de: stored.gueltig_bis_de || formatDateDe(stored.gueltig_bis) };
}
