/**
 * lib/din5008.js — das Raster eines deutschen Geschäftsbriefs (DIN 5008 Form B).
 *
 * Eine Implementierung, zwei Ausgaben:
 *   - brief.js       → mein Akquise-Anschreiben im Immersive-Markets-CI
 *   - render.js      → der Briefbogen, den der Kunde geschenkt bekommt, in
 *                      seinen Farben und Fonts
 *
 * Vorher war nur das Anschreiben sauber gesetzt (Falzmarken, Lochmarke,
 * Anschriftfeld auf Fensterposition, Infoblock mit Datum) und die Kundenvorlage
 * ein Logo mit Balken. Das ist die falsche Reihenfolge: Das Geschenk soll nicht
 * schlechter aussehen als die Verpackung.
 *
 * Maße (Form B, für Fensterumschläge DIN lang):
 *   45,0 mm  Oberkante Anschriftfeld (5 mm Rücksendeangabe)
 *   62,7 mm  Beginn der Anschriftzone
 *   98,4 mm  Betreffzeile / Beginn des Textbereichs
 *  105,0 mm  erste Falzmarke · 148,5 mm Lochmarke · 210,0 mm zweite Falzmarke
 *   25,0 mm  linker Rand · 20,0 mm rechter Rand
 */

/**
 * @typedef {object} BriefTheme
 * @property {string} ink        Textfarbe
 * @property {string} akzent     Akzentfarbe (Marken-/Hausfarbe)
 * @property {string} line       Linienfarbe (Falzmarken, Trenner)
 * @property {string} muted      Sekundärtext (Rücksendeangabe, Fuß)
 * @property {string} bodyFont   CSS-Font-Stack Fließtext
 * @property {string} headingFont CSS-Font-Stack Auszeichnung
 */

/** CSS des Briefrasters. Enthält KEINE @page-Regel — die setzt der Aufrufer. */
export function din5008Css(theme) {
  return `
.seite1{position:relative;width:210mm;height:297mm;overflow:hidden;background:#fff;color:${theme.ink};font-family:${theme.bodyFont}}
/* Falz- und Lochmarken: ohne sie ist ein Geschäftsbrief nicht sauber zu falten. */
.falz,.loch{position:absolute;left:5mm;width:8mm;height:0;border-top:.3pt solid ${theme.line}}
.falz-1{top:105mm}.falz-2{top:210mm}.loch{top:148.5mm;width:11mm;border-top-color:${theme.muted}}
.briefkopf{position:absolute;top:16mm;right:20mm;display:flex;align-items:center;gap:4mm}
.anschrift{position:absolute;top:45mm;left:25mm;width:85mm}
.ruecksende{font-size:6.5pt;color:${theme.muted};padding-bottom:1mm;border-bottom:.4pt solid ${theme.line};height:5mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.anschrift-block{margin-top:11.7mm;font-size:11pt;line-height:1.45}
.luecke{color:#a8231f;font-style:italic}
.infoblock{position:absolute;top:45mm;right:20mm;width:62mm;font-size:8pt;line-height:1.45}
.ib-name{font-weight:700;font-size:9pt}
.ib-role{color:${theme.muted};margin-bottom:2.5mm}
.infoblock dl{display:grid;grid-template-columns:18mm 1fr;row-gap:.6mm}
.infoblock dt{color:${theme.muted}}
.brieftext{position:absolute;top:96mm;left:25mm;right:20mm}
.betreffzeile{display:flex;align-items:flex-end;justify-content:space-between;gap:8mm;margin-bottom:7mm}
.betreff{font-family:${theme.headingFont};font-size:12pt;font-weight:700;line-height:1.3;letter-spacing:-.01em;max-width:118mm}
.brieffuss{position:absolute;left:25mm;right:20mm;bottom:12mm;border-top:.4pt solid ${theme.line};padding-top:2.5mm;font-size:6.6pt;line-height:1.5;color:${theme.muted}}
.akzentbalken{position:absolute;left:0;top:0;width:100%;height:2.2mm;background:${theme.akzent}}`;
}

/**
 * Baut die Briefseite. Alle Bausteine sind fertiges HTML — das Modul kennt
 * weder Immersive Markets noch den Kunden, nur das Raster.
 *
 * @param {object} teile
 * @param {string} [teile.kopf]        Briefkopf (Logo/Wortmarke), oben rechts
 * @param {string} teile.ruecksende    Rücksendeangabe (eine Zeile, klein)
 * @param {string[]} teile.anschrift   Zeilen des Anschriftfelds (HTML erlaubt)
 * @param {string} [teile.infoblock]   Infoblock rechts (Kontakt + Datum)
 * @param {string} [teile.betreff]     Betreffzeile
 * @param {string} [teile.inhalt]      Brieftext
 * @param {string} [teile.fuss]        Fußbereich
 * @param {boolean} [teile.akzentbalken] Farbbalken an der Oberkante
 */
export function din5008Seite(teile) {
  return `<section class="page seite1">
  ${teile.akzentbalken ? '<div class="akzentbalken"></div>' : ""}
  <div class="falz falz-1"></div><div class="falz falz-2"></div><div class="loch"></div>
  ${teile.kopf ? `<div class="briefkopf">${teile.kopf}</div>` : ""}
  <div class="anschrift">
    <div class="ruecksende">${teile.ruecksende || ""}</div>
    <div class="anschrift-block">${teile.anschrift.map((zeile) => `<div>${zeile}</div>`).join("")}</div>
  </div>
  ${teile.infoblock ? `<div class="infoblock">${teile.infoblock}</div>` : ""}
  <div class="brieftext">
    ${teile.betreff || ""}
    ${teile.inhalt || ""}
  </div>
  ${teile.fuss ? `<div class="brieffuss">${teile.fuss}</div>` : ""}
</section>`;
}

/** Infoblock aus Label/Wert-Paaren; leere Werte fallen weg. */
export function infoblockHtml({ name, rolle, zeilen }) {
  const paare = (zeilen || [])
    .filter(([, wert]) => wert)
    .map(([label, wert]) => `<dt>${label}</dt><dd>${wert}</dd>`)
    .join("");
  return `${name ? `<div class="ib-name">${name}</div>` : ""}${rolle ? `<div class="ib-role">${rolle}</div>` : ""}${paare ? `<dl>${paare}</dl>` : ""}`;
}
