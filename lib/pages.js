/**
 * lib/pages.js — Seitenkategorisierung, gemeinsam für alle Stufen.
 *
 * Lag ursprünglich nur in extract.js, wo sie das Zeichenbudget je Call steuert.
 * Die Bildauswahl (generate.js) nutzt dieselbe Einteilung als Kontext für den
 * Vision-Katalog: ob ein Bild von der Referenzenseite stammt, ändert seine
 * Lesart erheblich.
 *
 * Wichtig — die Kategorie ist ein SIGNAL, kein Ausschlusskriterium: „Referenzen"
 * heißt bei einem Ingenieurbüro „eigene Projektfotos" (Pfeiffer: alle 24 Bilder
 * liegen dort) und bei einem Sensorhersteller „Kundenlogos" (BROSA). Ein harter
 * Ausschluss hätte Pfeiffer den kompletten Motivpool gelöscht.
 */

// Kategorien analog zur Seitenauswahl in crawl.js.
export const CATEGORY_RES = {
  impressum: /impressum|imprint/i,
  kontakt: /kontakt|contact/i,
  ueber_uns: /ueber|über|about|unternehmen|firma|team|wir-/i,
  leistungen: /leistung|produkt|service|angebot|loesung|lösung|portfolio|sortiment/i,
  referenzen: /referenz|projekt|case/i,
};

/**
 * Kategorie einer Seite aus dem Pfad — nur noch NOTNAGEL für Alt-Crawls.
 *
 * Seit der LLM-gestützten Seitenauswahl (lib/page-selection.js) entscheidet die
 * Kategorie EINMAL beim Crawl und wird in pages.json persistiert. Diese Regex
 * hier trifft die Rubrikvokabel, nicht den Sachbegriff: "/armaturen/" ergibt
 * "sonstige", und "sonstige" bekommt im Produkt-Extract (extract.js) null
 * Zeichenbudget. Genau diese zweite, unabhängige Ableitung hätte den ganzen
 * Umbau wirkungslos gemacht — deshalb hat der gespeicherte Wert immer Vorrang.
 */
export function categorize(pageUrl, index) {
  if (index === 0) return "homepage";
  let pathname = "";
  try { pathname = new URL(pageUrl).pathname; } catch { /* ignore */ }
  for (const [cat, re] of Object.entries(CATEGORY_RES)) {
    if (re.test(pathname)) return cat;
  }
  return "sonstige";
}

/**
 * Kategorie der Fundseite eines Bildes — Reihenfolge aus meta.gecrawlte_seiten.
 * `gespeichert` ist die Map aus meta.seiten_kategorien; fehlt sie (Crawls von
 * vor dieser Änderung), greift die Pfad-Heuristik.
 */
export function seitenKategorien(gecrawlteSeiten = [], gespeichert = null) {
  const map = new Map();
  gecrawlteSeiten.forEach((url, i) => map.set(url, gespeichert?.[url] ?? categorize(url, i)));
  return map;
}
