/**
 * lib/adresse.js — zerlegt firma.standort in ein postalisch nutzbares
 * Anschriftfeld.
 *
 * Das CI-Profil liefert den Standort als EINEN String ("Gladbacher Straße 74,
 * 40219 Düsseldorf"), manchmal nur als Ort, manchmal gar nicht. Für einen Brief
 * im Fensterumschlag muss daraus Straße + "PLZ Ort" werden — und wenn das nicht
 * sicher gelingt, muss die Lücke SICHTBAR bleiben statt still eine unzustellbare
 * Adresse zu drucken.
 */

/** Deutsche PLZ: 5 Ziffern, gefolgt vom Ort. */
const PLZ_ORT = /\b(\d{5})\s+([^,;]+)/;

/**
 * @param {string|null} standort  firma.standort aus dem CI-Profil
 * @returns {{ok: boolean, strasse: string|null, plz: string|null, ort: string|null,
 *            plz_ort: string|null, grund: string|null}}
 */
export function parseStandort(standort) {
  const leer = { ok: false, strasse: null, plz: null, ort: null, plz_ort: null };
  const raw = String(standort ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return { ...leer, grund: "firma.standort ist leer." };

  const match = raw.match(PLZ_ORT);
  if (!match) {
    return { ...leer, grund: `Keine Postleitzahl in "${raw}" gefunden.` };
  }

  const [treffer, plz, ortRoh] = match;
  // Klammerzusätze ("(Gewerbegebiet)") gehören nicht in die Anschriftzeile.
  const ort = ortRoh.replace(/\s*\([^)]*\)\s*$/, "").replace(/[,;]\s*$/, "").trim();
  // Alles vor der PLZ ist die Straße; Länderpräfixe ("D-40219") fallen dabei weg.
  const strasse = raw
    .slice(0, raw.indexOf(treffer))
    .replace(/\b[A-Z]{1,3}\s*[-–]\s*$/, "")
    .replace(/[,;·|/–-]+\s*$/, "")
    .trim();

  if (!strasse) {
    return {
      ok: false, strasse: null, plz, ort, plz_ort: `${plz} ${ort}`,
      grund: `Nur Ort erkannt ("${plz} ${ort}"), keine Straße.`,
    };
  }
  // Ohne Hausnummer ist die Zustellung nicht gesichert — als Lücke melden.
  if (!/\d/.test(strasse)) {
    return {
      ok: false, strasse, plz, ort, plz_ort: `${plz} ${ort}`,
      grund: `Straße "${strasse}" ohne Hausnummer.`,
    };
  }

  return { ok: true, strasse, plz, ort, plz_ort: `${plz} ${ort}`, grund: null };
}
