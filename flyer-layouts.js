/**
 * flyer-layouts.js — die A5-Druckstücke (148 × 210 mm).
 *
 * Löst den einen A4-Flyer ab. A5 ist das Format, das ein Mittelständler
 * tatsächlich auf den Tresen legt und in den Briefumschlag steckt; A4 war eine
 * Vorgabe des Renderers, keine des Empfängers.
 *
 * Aufgebaut wie social-layouts.js: eine `shell()`, ein Renderer je Variante,
 * Farben und Raster aus lib/art-direction.js. Dieselbe Zeichnung trägt damit im
 * 1080er-Quadrat und auf A5 identische Proportionen — `cqw` rechnet gegen die
 * Bogenbreite, nicht gegen eine feste Pixelzahl.
 *
 * VARIANTENWAHL: jede Variante deklariert über `passt(ctx)`, welche Inhalte sie
 * braucht. Gerendert wird nur, was sich aus belegten Profildaten füllen lässt —
 * ein Referenzprojekt-Flyer ohne Referenzprojekt wäre entweder leer oder
 * erfunden. Das Unternehmensprofil läuft immer, es deckt sich inhaltlich mit dem
 * bisherigen `pkg.flyer`.
 *
 * Die drei faktenhungrigen Varianten aus der Vorlagensammlung (Recruiting,
 * Referenzprojekt, Service & Wartung) kommen mit dem Fakten-Inventar in Stufe 2
 * dazu — vorher gibt es im Paket keine offenen Stellen, keine Projekt-Kennzahlen
 * und keine Servicezeiten, aus denen sie sich ehrlich füllen ließen.
 */

import { escapeHtml } from "./lib/text.js";
import { asArray } from "./lib/io.js";
import { baseCss, FIT_SCRIPT, SCALE, logoAuf } from "./lib/art-direction.js";

/** A5 bei 96 dpi — für die Vorschau-PNGs derselben HTML-Dokumente. */
export const A5_PX = { width: 559, height: 794 };

/** Fehlende Angabe als sichtbarer Platzhalter statt stiller Leerstelle. */
const fill = (value) => (value ? escapeHtml(value) : '<em class="fill">Bitte ergänzen</em>');

/** Claim-Deckel wie bei den Social-Motiven: darüber ist es kein Kicker mehr. */
const CLAIM_MAX = 48;

function shell(ctx, css, body) {
  const { theme } = ctx;
  return `<!doctype html>
<html><head><meta charset="utf-8">${theme.fontLinks}<style>
@page{size:A5;margin:0}
*{box-sizing:border-box}
html,body{margin:0;width:148mm;height:210mm;overflow:hidden;font-family:${theme.bodyFont}}
.canvas{width:148mm;height:210mm;background:${ctx.surface};color:${ctx.ink}}
.fill{color:#8a93a6;font-style:italic}
${baseCss(ctx, theme)}
.brand-row{width:100%;display:flex;align-items:center;justify-content:space-between;gap:3cqw}
.main{margin-top:auto;display:grid;gap:${SCALE.gap}cqw}
${css}
</style></head><body><div class="canvas">${body}</div>${FIT_SCRIPT}</body></html>`;
}

function logoMark(ctx, { w = 17, h = 9 } = {}) {
  const { logo, company, ink, logoFilter = "none", logoPlatte = false } = ctx;
  if (!logo) {
    return `<div style="color:${ink};font-weight:900;font-size:3cqw;letter-spacing:-.01em;white-space:nowrap">${escapeHtml(company)}</div>`;
  }
  const img = `<img src="${logo}" alt="${escapeHtml(company)}" style="width:${w}cqw;height:${h}cqw;object-fit:contain;object-position:left center;display:block;filter:${logoFilter}">`;
  return logoPlatte
    ? `<span style="display:inline-flex;background:#fff;border-radius:1.4cqw;padding:1.6cqw 2cqw">${img}</span>`
    : img;
}

function brandRow(ctx, opts) {
  const roh = String(ctx.claim ?? "").trim();
  const claim = roh.length <= CLAIM_MAX ? roh : "";
  const rechts = claim
    ? `<span class="kicker fit" data-fit data-min="7" style="display:block;color:${ctx.ink};opacity:.82;max-width:44cqw;max-height:5cqw;text-align:right">${escapeHtml(claim)}</span>`
    : "";
  return `<div class="brand-row">${logoMark(ctx, opts)}${rechts}</div>`;
}

/** Kontaktfuß mit QR — identisch in allen Varianten, damit der Bogen liest wie ein Set. */
function kontaktFuss(ctx) {
  const { contact, qr, cta } = ctx;
  return `<div class="kontakt">
<div class="kontakt-text">${cta ? `<strong class="fit" data-fit data-min="8" style="max-height:8cqw;display:block">${escapeHtml(cta)}</strong>` : ""}
<span>${fill(contact.phone)}<br>${fill(contact.email)}<br>${escapeHtml(contact.website)}</span></div>
<div class="qr"><img src="${qr}" alt="QR-Code"></div>
</div>`;
}

const KONTAKT_CSS = (ctx) => `
.kontakt{display:flex;justify-content:space-between;align-items:flex-end;gap:4cqw;border-top:.14cqw solid ${ctx.line};padding-top:3cqw}
.kontakt-text strong{font-family:${ctx.theme.headingFont};font-size:2.9cqw;line-height:1.15;margin-bottom:1.4cqw}
.kontakt-text span{font-size:2cqw;line-height:1.55;opacity:.82}
.qr{width:17cqw;height:17cqw;background:#fff;border-radius:1.2cqw;padding:1cqw;flex:none}
.qr img{width:100%;height:100%;display:block}`;

// ── 1. Unternehmensprofil ────────────────────────────────────────────────
// Foto oben, Panel unten, drei nummerierte Leistungen. Läuft immer: der
// Datensatz deckt sich mit dem bisherigen A4-Flyer.
function unternehmensprofil(ctx) {
  const { flyer, hero } = ctx;
  const services = asArray(flyer.usps)
    .slice(0, 3)
    .map(
      (usp, i) =>
        `<div class="service"><span class="icon">${String(i + 1).padStart(2, "0")}</span><span class="fit" data-fit data-min="8" style="max-height:6cqw">${escapeHtml(usp.title)}</span></div>`
    )
    .join("");

  return shell(
    ctx,
    `${KONTAKT_CSS(ctx)}
/* Vertikaler Stapel statt absoluter Prozentteilung.
 *
 * Vorher lagen Foto (bis 48 %) und Panel (ab 48 %) absolut übereinander, während
 * der Text in einer eigenen, über das ganze Blatt gespannten Safe-Area hing —
 * .main mit margin-top:auto am unteren Rand. Wie hoch der Textblock ausfällt,
 * entscheidet aber die Headline: bei drei Zeilen wanderte seine Oberkante über
 * die Bildkante, und die Headline stand halb im Foto, halb im Panel.
 *
 * Als Flex-Spalte sind Fotoband und Panel echte Geschwister-Boxen. Der Text liegt
 * IM Panel und kann die Kante konstruktiv nicht mehr überschreiten — unabhängig
 * davon, wie lang die Headline eines Kunden ist. */
.sheet{position:absolute;inset:0;display:flex;flex-direction:column}
.hero{position:relative;flex:0 0 34%;--photo:url("${hero || ""}");--overlay:linear-gradient(180deg,rgba(8,13,17,.52) 0%,rgba(8,13,17,.18) 46%,rgba(8,13,17,.58) 100%)}
/* Schlägt .photo>* aus baseCss (position:relative) bewusst nieder. */
.hero .brand{position:absolute;top:${SCALE.safe}cqw;left:${SCALE.safe}cqw;right:${SCALE.safe}cqw;color:#fff;z-index:2}
.panel{flex:1 1 auto;min-height:0;background:${ctx.surface};display:flex;flex-direction:column;padding:${SCALE.safe}cqw}
/* Im Panel wird von OBEN gesetzt — der Kontaktfuß hängt unten, nicht der Text. */
.main{margin-top:0;gap:2.2cqw;max-width:92cqw}
.headline{font-size:9.1cqw;max-height:24cqw}
.copy{font-size:2.35cqw;max-width:84cqw;max-height:8cqw;opacity:.88}
.services{display:grid;gap:1.8cqw;margin-top:1.4cqw}
.service{display:flex;align-items:center;gap:2cqw;font-size:2.3cqw;font-weight:800}
.icon{display:grid;place-items:center;width:5.4cqw;height:5.4cqw;border:.16cqw solid ${ctx.signal};color:${ctx.signal};border-radius:50%;font-size:2cqw;font-weight:900;flex:0 0 auto}
.foot{margin-top:auto;padding-top:3cqw}
.qr{width:15cqw;height:15cqw}`,
    `<div class="sheet">
<div class="photo hero"><div class="brand">${brandRow(logoAuf(ctx, "dunkel"))}</div></div>
<div class="panel">
<div class="main"><div class="bar"></div><h1 class="headline fit" data-fit data-min="14">${escapeHtml(flyer.headline)}</h1><p class="copy fit" data-fit data-min="8">${escapeHtml(flyer.subline)}</p>
<div class="services">${services}</div></div>
<div class="foot">${kontaktFuss(ctx)}</div>
</div></div>
<div class="edge"></div>`
  );
}

// ── 2. Leistungsübersicht ────────────────────────────────────────────────
// Ohne Foto: drei Leistungen mit eigener Beschreibung. Braucht mindestens drei
// belegte Produkte/Leistungen aus dem Profil.
function leistungen(ctx) {
  const { flyer, produkte } = ctx;
  const zeilen = produkte
    .slice(0, 3)
    .map(
      (p, i) => `<div class="leistung">
<span class="nr">${String(i + 1).padStart(2, "0")}</span>
<div><h3 class="fit" data-fit data-min="9" style="max-height:8cqw">${escapeHtml(p.name)}</h3>
<p class="fit" data-fit data-min="7" style="max-height:12cqw">${escapeHtml(p.kurzbeschreibung ?? "")}</p></div></div>`
    )
    .join("");

  return shell(
    ctx,
    `${KONTAKT_CSS(ctx)}
.band{position:absolute;top:0;left:0;right:0;height:15cqw;background:${ctx.flaeche};color:${ctx.flaecheInk};display:flex;align-items:center;justify-content:space-between;padding:0 ${SCALE.safe}cqw;gap:3cqw;z-index:5}
.safe{top:${15 + SCALE.safe}cqw;gap:3cqw}
.main{margin-top:0;gap:2.2cqw}
.headline{font-size:8cqw;max-height:22cqw}
.copy{font-size:2.3cqw;max-width:84cqw;max-height:10cqw;opacity:.86}
.liste{display:grid;gap:3.4cqw;margin-top:3cqw}
.leistung{display:grid;grid-template-columns:9cqw 1fr;gap:2.6cqw;align-items:start}
.nr{font-family:${ctx.theme.headingFont};font-size:5.2cqw;line-height:.9;font-weight:900;color:${ctx.signal}}
.leistung h3{font-family:${ctx.theme.headingFont};font-size:3.1cqw;line-height:1.1;margin:0 0 1.2cqw;font-weight:800}
.leistung p{font-size:2.05cqw;line-height:1.5;margin:0;opacity:.84}
.foot{margin-top:auto;padding-top:3cqw}`,
    `<div class="band">${brandRow(logoAuf(ctx, ctx.flaecheInk === "#ffffff" ? "dunkel" : "hell"), { w: 15, h: 8 })}</div>
<div class="safe"><div class="main"><div class="bar"></div><h1 class="headline fit" data-fit data-min="13">${escapeHtml(flyer.headline)}</h1><p class="copy fit" data-fit data-min="8">${escapeHtml(flyer.subline)}</p></div>
<div class="liste">${zeilen}</div>
<div class="foot">${kontaktFuss(ctx)}</div></div>`
  );
}

/**
 * Das Variantenregister. `passt(ctx)` ist die Eignungsprüfung: sie entscheidet
 * allein anhand vorhandener, belegter Daten — nie anhand einer Vermutung.
 */
export const FLYER_VARIANTS = [
  {
    id: "unternehmensprofil",
    titel: "Unternehmensprofil",
    // Dunkle Markenflaeche unter dem Foto — der Bogen soll auf dem Tresen tragen.
    colorway: "dunkel",
    passt: (ctx) => asArray(ctx.flyer?.usps).length >= 3,
    render: unternehmensprofil,
  },
  {
    id: "leistungen",
    titel: "Leistungsübersicht",
    // Papier mit Markenband oben: die Gegenfassung zum Unternehmensprofil.
    colorway: "hell",
    passt: (ctx) => ctx.produkte.length >= 3,
    render: leistungen,
  },
];

/** Alle Varianten, die sich aus diesem Paket füllen lassen. */
export function passendeVarianten(ctx) {
  return FLYER_VARIANTS.filter((v) => v.passt(ctx));
}
