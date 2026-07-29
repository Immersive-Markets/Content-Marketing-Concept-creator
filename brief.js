/**
 * brief.js — persönlicher Akquise-Brief als druckfertiges A4-PDF (4 Seiten).
 *
 * Seite 1: DIN-5008-Geschäftsbrief im Immersive-Markets-CI. Anschriftfeld für
 *          Fensterumschlag, QR-Code + abtippbarer Klartext-Link zur Landingpage,
 *          Gültigkeitsdatum, Datenschutz-/Absenderfuß, freie Unterschriftsfläche.
 * Seite 2: Social Media — Kanalstrategie, ein Beispielmotiv je Kanal, Redaktionsplan.
 * Seite 3: Druck & Geschäftsausstattung — Flyer, Briefbogen, Rechnung, Visitenkarte.
 * Seite 4: SEO & Auffindbarkeit, Empfehlungen, Deck-Vorschau, großer Abschluss-CTA.
 *
 * Jede Vorschauseite trägt Auszug-Zähler ("3 von 12 Motiven") und eine Fußleiste
 * mit Mini-QR: Das Papier ist die Vorschau, das Ziel ist der Landingpage-Aufruf.
 *
 * Der Text kommt aus lib/brief-text.js (ein Structured-Output-Call mit
 * Belegzwang). Es gibt bewusst KEINEN Platzhalter-Modus: ein Brief mit
 * Dummy-Text wäre nach dem Druck nicht mehr einzufangen.
 *
 * Aufruf: node brief.js output/<firmen-slug> [--nur-pdf]
 *   --nur-pdf  rendert aus einer vorhandenen brief/brief.json neu (kein API-Call),
 *              z.B. nachdem du Anrede oder Anschrift von Hand korrigiert hast.
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { chromium } from "playwright";
import QRCode from "qrcode";
import { readJson, writeJson, writeText, ensureDir, asArray, dataUri } from "./lib/io.js";
import { escapeHtml, PLATFORM_LABEL } from "./lib/text.js";
import { createValidator, assertValid } from "./lib/validate.js";
import { formatDateDe, formatDayShort } from "./lib/dates.js";
import { readLeadWindow } from "./lib/lead-window.js";
import { parseStandort } from "./lib/adresse.js";
import { generateBriefText, pickEmpfaenger } from "./lib/brief-text.js";
import { analyseLogoTon } from "./lib/logo-tone.js";
import { din5008Css, din5008Seite, infoblockHtml } from "./lib/din5008.js";
import { IM } from "./deck-slides.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const esc = escapeHtml;

/** Basis-URL der Lead-Landingpages. Der Pfad ist identisch zum Ordnernamen. */
const LANDING_BASE = process.env.IM_LANDING_BASE || "https://www.immersive-markets.de";

const FONT_LINKS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700&family=Archivo+Expanded:wght@600;700;800&family=Martian+Mono:wght@400;500&display=swap" rel="stylesheet">`;

// ── Auswahl der Vorschau-Motive ──────────────────────────────────────────

/**
 * Ein Motiv je Plattform, KI-generierte bevorzugt: der HTML-Fallback ist als
 * Beweisstück schwächer, weil er nach Vorlage statt nach Kampagne aussieht.
 */
export function pickVorschauMotive(social) {
  const gewaehlt = [];
  const themen = new Set();
  const nimm = (entry) => {
    gewaehlt.push(entry);
    themen.add(entry.headline);
  };

  for (const platform of ["linkedin", "instagram", "facebook"]) {
    const kandidaten = asArray(social).filter((entry) => entry.platform === platform);
    if (!kandidaten.length) continue;
    // Der Contentplan wiederholt Themen über die Kanäle — drei Motive mit
    // derselben Headline sähen auf Papier nach Copy-Paste aus.
    const frisch = kandidaten.filter((entry) => !themen.has(entry.headline));
    const pool = frisch.length ? frisch : kandidaten;
    nimm(pool.find((entry) => entry.source === "ai") || pool[0]);
  }
  // Weniger als drei Plattformen im Paket: mit den nächstbesten auffüllen.
  for (const entry of asArray(social)) {
    if (gewaehlt.length >= 3) break;
    if (!gewaehlt.includes(entry)) nimm(entry);
  }
  return gewaehlt.slice(0, 3);
}

// ── Seitenbausteine ──────────────────────────────────────────────────────

function seitenkopf(nummer, firmenName, imLogoInline) {
  return `<div class="kopf">
    <div class="kopf-marke">${imLogoInline}<span>Immersive Markets</span></div>
    <div class="kopf-meta">Marketingkonzept ${esc(firmenName)} · Seite ${nummer}</div>
  </div>`;
}

function qrKasten(qrData, url, gueltigBis, { gross = false } = {}) {
  return `<div class="qr-kasten${gross ? " gross" : ""}">
    <img class="qr" src="${qrData}" alt="QR-Code zur Landingpage">
    <div class="qr-text">
      <div class="qr-label">IHR KONZEPT ONLINE</div>
      <div class="qr-url">${esc(url.replace(/^https?:\/\//, ""))}</div>
      <p class="qr-note">Alle Entwürfe, Motive, Druckdaten und Analysen — kostenlos herunterladen, ohne Anmeldung und ohne Verpflichtung. Abrufbar bis ${esc(gueltigBis)}.</p>
    </div>
  </div>`;
}

function seite1({ text, empfaenger, adresse, firmenName, imBrand, kundenLogo, qrData, url, window, datum }) {
  const person = imBrand.person;
  const anschriftZeilen = [
    esc(firmenName),
    empfaenger ? esc(`${empfaenger.name}`) : "z. H. der Geschäftsführung",
    adresse.strasse ? esc(adresse.strasse) : '<span class="luecke">Straße und Hausnummer ergänzen</span>',
    adresse.plz_ort ? esc(adresse.plz_ort) : '<span class="luecke">PLZ und Ort ergänzen</span>',
  ];

  // Der Kernsatz steht wörtlich in einem der Absätze (lib/brief-text.js prüft
  // das) und wird dort hervorgehoben — nicht als eigener Block wiederholt.
  const kern = text.kernsatz ? esc(text.kernsatz) : "";
  const absaetze = text.absaetze
    .map((a) => {
      const html = esc(a.text);
      return `<p>${kern && html.includes(kern) ? html.replace(kern, `<span class="kern">${kern}</span>`) : html}</p>`;
    })
    .join("");

  return din5008Seite({
    kopf: `<div class="im-mark">IM</div><div class="im-name">IMMERSIVE<br>MARKETS</div>`,
    ruecksende: `${esc(person.name)} · ${esc(person.address || "")}`,
    anschrift: anschriftZeilen,
    infoblock: infoblockHtml({
      name: esc(person.name),
      rolle: esc(person.role),
      zeilen: [
        ["Telefon", person.phone ? esc(person.phone) : null],
        ["E-Mail", esc(person.email)],
        ["Web", esc(imBrand.brand.website)],
        ["Datum", esc(datum)],
      ],
    }),
    betreff: `<div class="betreffzeile">
      <h1 class="betreff">${esc(text.betreff)}</h1>
      ${kundenLogo ? `<img class="kundenlogo" src="${kundenLogo.src}" alt="${esc(firmenName)}" style="filter:${kundenLogo.filter}">` : ""}
    </div>`,
    inhalt: `${qrKasten(qrData, url, window.gueltig_bis_de)}
    <p class="anrede">${esc(text.anrede.zeile)}</p>
    ${absaetze}
    <p class="cta">${esc(text.cta)}</p>
    <div class="gruss">
      <p>Mit freundlichen Grüßen</p>
      <div class="signatur"></div>
      <p class="signatur-name">${esc(person.name)}</p>
    </div>`,
    fuss: `<div class="fuss-recht">Ihre Daten stammen ausschließlich aus öffentlich zugänglichen Quellen Ihrer Website und Ihrem Impressum. Der Nutzung zu Werbezwecken können Sie jederzeit formlos widersprechen: ${esc(person.email)}.</div>
    <div class="fuss-absender">${esc(person.name)} · ${esc(person.role)} · ${esc(person.address || "")} · ${esc(person.phone || "")} · ${esc(person.email)} · ${esc(imBrand.brand.website)}</div>`,
  });
}

/** Lange Themen sprengen sonst die Zeilenhöhe und damit die Seitenaufteilung. */
function kuerze(value, max) {
  const text = String(value ?? "").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Kürzt an der letzten Satzgrenze vor dem Limit. Ein mitten im Satz
 * abgeschnittener Fließtext ("… die sowohl die klassische Auffindbarkeit in…")
 * sieht in einem Kundendokument nach Panne aus, ein vollständiger Satz nicht.
 */
function kuerzeSatz(value, max) {
  const text = String(value ?? "").trim();
  if (text.length <= max) return text;

  // Letztes Satzende innerhalb des Budgets suchen und dort schneiden. Bewusst
  // ein zusammenhängender Präfix des Originals: Sätze aus Regex-Treffern neu
  // zusammenzusetzen kann Textstücke verschlucken und einen Satz erzeugen, der
  // grammatisch aussieht, aber etwas anderes behauptet als die Quelle.
  // "(Schema.org)" ist dabei kein Satzende — der Punkt steht ohne Leerzeichen.
  const schnitt = text.slice(0, max);
  const satzenden = [...schnitt.matchAll(/[.!?](\s|$)/g)];
  const letztes = satzenden.at(-1);
  if (letztes) return text.slice(0, letztes.index + 1).trim();

  // Kein Satzende im Budget: an der Wortgrenze trennen.
  const wort = schnitt.lastIndexOf(" ");
  return `${(wort > 0 ? schnitt.slice(0, wort) : schnitt).trimEnd()} …`;
}

/**
 * Auszug-Marke: „3 von 12". Jede Vorschausektion trägt eine — der Empfänger
 * soll nie glauben, das Papier sei bereits das ganze Konzept. Das Ziel des
 * Briefs ist der Landingpage-Aufruf, nicht die Vollständigkeit auf Papier.
 */
function auszug(gezeigt, gesamt, einheit) {
  if (!gesamt || gesamt <= gezeigt) return `<span class="auszug">${gezeigt} ${esc(einheit)}</span>`;
  return `<span class="auszug"><strong>${gezeigt} von ${gesamt}</strong> ${esc(einheit)}</span>`;
}

/** Schmale Leiste am Fuß jeder Vorschauseite: Mini-QR + abtippbarer Link. */
function fussleiste(qrData, url) {
  return `<div class="seiten-fuss">
    <img src="${qrData}" alt="QR-Code">
    <div>
      <strong>Das ist ein Auszug — das vollständige Konzept liegt online.</strong>
      <span>Ansehen und alles kostenlos herunterladen: ${esc(url.replace(/^https?:\/\//, ""))}</span>
    </div>
  </div>`;
}

/** Seite 2 — Social Media: Kanalstrategie, Beispielmotive, Contentplan. */
function seiteSocial({ text, kurzName, kanaele, motive, plan, zahlen, qrData, url, imLogoInline }) {
  const kanalKarten = kanaele
    .map((k) => `<div class="kanal">
      <div class="kanal-kopf">${esc(PLATFORM_LABEL[k.channel] || k.channel)}</div>
      <p class="kanal-rolle">${esc(k.role)}</p>
      ${k.frequency ? `<div class="kanal-meta">${esc(k.frequency)}</div>` : ""}
    </div>`)
    .join("");

  const motivKarten = motive
    .map((m) => `<figure class="motiv"><img src="${m.src}" alt="${esc(m.headline)}"><figcaption><strong>${esc(PLATFORM_LABEL[m.platform] || m.platform)}</strong>${esc(m.headline)}</figcaption></figure>`)
    .join("");

  const planZeilen = plan
    .map((eintrag) => `<tr><td>${esc(formatDayShort(eintrag.date))}</td><td>${esc(PLATFORM_LABEL[eintrag.platform] || eintrag.platform)}</td><td>${esc(kuerze(eintrag.topic, 52))}</td><td>${esc(kuerze(eintrag.format, 20))}</td></tr>`)
    .join("");

  return `<section class="page innenseite">
  ${seitenkopf(2, kurzName, imLogoInline)}
  <h2 class="seiten-h1">Social Media für ${esc(kurzName)}</h2>
  <p class="seiten-lead">${esc(text.vorschau_intro)}</p>

  ${kanalKarten ? `<h3 class="seiten-h2">Die drei Kanäle <span class="h2-zusatz">und wozu sie dienen</span></h3>
  <div class="kanaele">${kanalKarten}</div>` : ""}

  ${motivKarten ? `<h3 class="seiten-h2">Fertige Beiträge ${auszug(motive.length, zahlen.motiveGesamt, "Motiven")}</h3>
  <div class="motive">${motivKarten}</div>` : ""}

  ${planZeilen ? `<h3 class="seiten-h2">Redaktionsplan ${auszug(plan.length, zahlen.planGesamt, "Beiträgen")}</h3>
  <table class="plan"><thead><tr><th>Datum</th><th>Kanal</th><th>Thema</th><th>Format</th></tr></thead><tbody>${planZeilen}</tbody></table>` : ""}

  ${fussleiste(qrData, url)}
</section>`;
}

/** Seite 3 — Druck & Geschäftsausstattung. */
function seiteDruck({ kurzName, druckstuecke, qrData, url, imLogoInline }) {
  const karten = druckstuecke
    .map((d) => `<figure class="druck"><div class="druck-bild"><img src="${d.src}" alt="${esc(d.titel)}"></div><figcaption><strong>${esc(d.titel)}</strong>${esc(d.meta)}</figcaption></figure>`)
    .join("");

  return `<section class="page innenseite">
  ${seitenkopf(3, kurzName, imLogoInline)}
  <h2 class="seiten-h1">Druck &amp; Geschäftsausstattung</h2>
  <p class="seiten-lead">Briefbogen, Rechnungsvorlage, Flyer und Visitenkarten im Branding von ${esc(kurzName)} — als druckfähige PDFs und offene Vorlagen zum Download.</p>

  <div class="drucke">${karten}</div>

  <p class="entwurf-hinweis">Alle Stücke sind Entwürfe. Sie dürfen sie ohne Rückfrage verwenden, anpassen und drucken lassen.</p>
  ${fussleiste(qrData, url)}
</section>`;
}

/** Seite 4 — SEO & Auffindbarkeit, plus der große Abschluss-CTA. */
function seiteSeo({ text, kurzName, seo, empfehlungen, zahlen, deckVorschau, qrData, url, window, imLogoInline }) {
  const befundKarten = text.befunde
    .map((b) => `<div class="befund"><div class="befund-titel">${esc(b.titel)}</div><p>${esc(b.text)}</p></div>`)
    .join("");

  const empfehlungsZeilen = empfehlungen
    .map((r) => `<li><span class="prio prio-${esc(String(r.priority || "").toLowerCase())}">${esc(r.priority || "")}</span><strong>${esc(r.title)}</strong>${esc(kuerzeSatz(r.description, 165))}</li>`)
    .join("");

  const deckBlock = deckVorschau
    ? `<div class="deck-block"><img src="${deckVorschau}" alt="Präsentation"><p><strong>Das komplette Konzept als Präsentation</strong>${zahlen.folien ? ` — ${zahlen.folien} Folien` : ""}: Status quo, Ziele, Kanalstrategie, Contentplan und Beispielposts. Liegt als PDF zum Download bereit.</p></div>`
    : "";

  return `<section class="page innenseite">
  ${seitenkopf(4, kurzName, imLogoInline)}
  <h2 class="seiten-h1">Gefunden werden — Website &amp; KI-Suche</h2>
  ${seo?.summary ? `<p class="seiten-lead">${esc(kuerzeSatz(seo.summary, 400))}</p>` : ""}

  <h3 class="seiten-h2">Drei Beobachtungen von Ihrer Website</h3>
  <div class="befunde">${befundKarten}</div>

  ${empfehlungsZeilen ? `<h3 class="seiten-h2">Empfehlungen ${auszug(empfehlungen.length, zahlen.empfehlungenGesamt, "Maßnahmen")}</h3>
  <ul class="empfehlungen">${empfehlungsZeilen}</ul>` : ""}

  <div class="seite4-fluss">${deckBlock}</div>
  ${qrKasten(qrData, url, window.gueltig_bis_de, { gross: true })}
</section>`;
}

// ── Dokument ─────────────────────────────────────────────────────────────

/**
 * @param ctx.fs  Schriftgröße des Brieftexts in pt. Der Renderer verkleinert
 *                sie schrittweise, falls der Text sonst in den Fußbereich läuft.
 */
export function buildBriefHtml(ctx) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
<title>Brief ${esc(ctx.firmenName)}</title>
${FONT_LINKS}
<style>
:root{--fs:${ctx.fs ?? 10.4}pt}
@page{size:A4;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:#fff;color:${IM.ink};font-family:'Archivo',Arial,Helvetica,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{position:relative;width:210mm;height:297mm;overflow:hidden;background:#fff;page-break-after:always}
.page:last-child{page-break-after:auto}

/* ── Seite 1: DIN 5008 Form B (Raster aus lib/din5008.js) ─────────────── */
${din5008Css({
  ink: IM.ink,
  akzent: IM.lime,
  line: IM.line,
  muted: "#6f6c60",
  bodyFont: "'Archivo',Arial,Helvetica,sans-serif",
  headingFont: "'Archivo Expanded','Archivo',sans-serif",
})}
.im-mark{width:13mm;height:13mm;background:${IM.lime};color:${IM.ink};font-family:'Archivo Expanded','Archivo',sans-serif;font-weight:800;font-size:16pt;display:flex;align-items:center;justify-content:center}
.im-name{font-family:'Archivo Expanded','Archivo',sans-serif;font-weight:800;font-size:9pt;line-height:1.15;letter-spacing:.04em}
.kundenlogo{max-height:11mm;max-width:38mm;object-fit:contain}
.qr-kasten{float:right;width:52mm;margin:0 0 5mm 8mm;border:.6pt solid ${IM.ink};padding:4mm;background:${IM.bone}}
.qr-kasten .qr{display:block;width:100%;height:auto;background:#fff}
.qr-label{font-family:'Martian Mono',monospace;font-size:5.6pt;letter-spacing:.12em;color:${IM.moss};margin:3mm 0 1mm}
.qr-url{font-family:'Archivo Expanded','Archivo',sans-serif;font-weight:700;font-size:9pt;line-height:1.25;word-break:break-word}
.qr-note{font-size:6.8pt;line-height:1.42;color:#4a4840;margin-top:2mm}
.brieftext p{font-size:var(--fs);line-height:1.55;margin-bottom:3.2mm;hyphens:auto}
.anrede{margin-bottom:3.6mm}
/* Genau EIN Satz im Brief wird hervorgehoben — der, der bleibt, wenn nichts
   daraus wird. Unterlegt statt fett: liest sich ruhiger und druckt sauber. */
.kern{background:linear-gradient(transparent 62%, ${IM.lime} 62%);padding:0 .3mm}
.gruss{clear:both;padding-top:2mm}
.signatur{height:22mm}
.signatur-name{font-weight:600}
.fuss-absender{margin-top:1.2mm;color:#8b887d}

/* ── Innenseiten ──────────────────────────────────────────────────────── */
.innenseite{padding:18mm 20mm 16mm 25mm}
.kopf{display:flex;align-items:center;justify-content:space-between;border-bottom:.5pt solid ${IM.line};padding-bottom:3mm;margin-bottom:9mm}
.kopf-marke{display:flex;align-items:center;gap:2.5mm;font-family:'Archivo Expanded','Archivo',sans-serif;font-weight:700;font-size:8pt}
.kopf-marke .im-mark-sm{width:6mm;height:6mm;background:${IM.lime};display:flex;align-items:center;justify-content:center;font-size:6.5pt;font-weight:800}
.kopf-meta{font-family:'Martian Mono',monospace;font-size:6pt;letter-spacing:.1em;color:#8b887d}
.seiten-h1{font-family:'Archivo Expanded','Archivo',sans-serif;font-size:16pt;font-weight:800;letter-spacing:-.02em;line-height:1.15;margin-bottom:3mm}
.seiten-lead{font-size:9.5pt;line-height:1.55;color:#4a4840;max-width:150mm;margin-bottom:8mm}
.seiten-h2{font-family:'Archivo Expanded','Archivo',sans-serif;font-size:10pt;font-weight:700;margin:7mm 0 3.5mm;padding-bottom:1.5mm;border-bottom:.5pt solid ${IM.line};display:flex;align-items:baseline;justify-content:space-between;gap:4mm}
.h2-zusatz{font-family:'Archivo',sans-serif;font-weight:400;font-size:8pt;color:#8b887d}
.auszug{font-family:'Martian Mono',monospace;font-size:6.2pt;letter-spacing:.06em;color:${IM.moss};font-weight:400;white-space:nowrap}
.auszug strong{font-weight:600;color:${IM.ink}}
.kanaele{display:grid;grid-template-columns:repeat(3,1fr);gap:5mm}
.kanal{border-top:1.2mm solid ${IM.lime};padding-top:3mm}
.kanal-kopf{font-family:'Archivo Expanded','Archivo',sans-serif;font-weight:700;font-size:9.5pt;margin-bottom:1.5mm}
.kanal-rolle{font-size:8pt;line-height:1.45;color:#4a4840}
.kanal-meta{font-family:'Martian Mono',monospace;font-size:6pt;color:#8b887d;margin-top:2mm}
.empfehlungen{list-style:none}
.empfehlungen li{font-size:8pt;line-height:1.45;color:#4a4840;padding:2.4mm 0;border-bottom:.3pt solid ${IM.line}}
.empfehlungen strong{display:inline;color:${IM.ink};margin-right:1.5mm}
.prio{display:inline-block;font-family:'Martian Mono',monospace;font-size:5.6pt;letter-spacing:.08em;text-transform:uppercase;border:.4pt solid ${IM.line};padding:.4mm 1.2mm;margin-right:2mm;color:#8b887d;vertical-align:1px}
.prio-hoch{background:${IM.lime};border-color:${IM.lime};color:${IM.ink}}
/* Auszug-Leiste am Fuß der Vorschauseiten — jede Seite nennt die Adresse. */
.seiten-fuss{position:absolute;left:25mm;right:20mm;bottom:12mm;display:flex;align-items:center;gap:4mm;border-top:.5pt solid ${IM.ink};padding-top:3mm}
.seiten-fuss img{width:14mm;height:14mm;flex:0 0 14mm}
.seiten-fuss strong{display:block;font-size:8pt;font-family:'Archivo Expanded','Archivo',sans-serif;font-weight:700}
.seiten-fuss span{display:block;font-size:7.4pt;color:#4a4840;margin-top:.8mm}
.motive{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}
.motiv img{width:100%;aspect-ratio:1/1;object-fit:cover;border:.4pt solid ${IM.line};display:block}
.motiv figcaption,.druck figcaption{font-size:7pt;line-height:1.4;color:#6f6c60;margin-top:2mm}
.motiv figcaption strong,.druck figcaption strong{display:block;color:${IM.ink};font-size:7.5pt}
.drucke{display:grid;grid-template-columns:repeat(2,1fr);gap:7mm 8mm}
.druck-bild{height:82mm;background:${IM.bone};border:.4pt solid ${IM.line};display:flex;align-items:center;justify-content:center;padding:4mm}
.druck-bild img{max-width:100%;max-height:100%;object-fit:contain}
.entwurf-hinweis{margin-top:5mm;font-size:7.4pt;color:#8b887d}
.befunde{display:grid;grid-template-columns:repeat(3,1fr);gap:5mm}
.befund{border-top:1.2mm solid ${IM.lime};padding-top:3mm}
.befund-titel{font-family:'Archivo Expanded','Archivo',sans-serif;font-weight:700;font-size:9pt;margin-bottom:1.5mm}
.befund p{font-size:8pt;line-height:1.5;color:#4a4840}
table.plan{width:100%;border-collapse:collapse;font-size:7.6pt}
table.plan th{text-align:left;font-family:'Martian Mono',monospace;font-size:5.8pt;letter-spacing:.1em;color:${IM.moss};border-bottom:.5pt solid ${IM.ink};padding:0 2mm 1.5mm 0}
table.plan td{padding:1.4mm 2mm 1.4mm 0;border-bottom:.3pt solid ${IM.line};line-height:1.35;vertical-align:top}
table.plan td:first-child{white-space:nowrap;font-family:'Martian Mono',monospace;font-size:6.4pt;color:#6f6c60}
.deck-block{display:flex;align-items:center;gap:5mm;margin-top:6mm}
.deck-block img{width:62mm;border:.4pt solid ${IM.line};display:block}
.deck-block p{font-size:8pt;line-height:1.5;color:#4a4840}
/* Der QR-Kasten sitzt fest am Seitenfuß — er ist der Handlungsaufruf und darf
   nie vom Inhalt darüber aus der Seite geschoben werden. */
.qr-kasten.gross{position:absolute;left:25mm;right:20mm;bottom:16mm;float:none;width:auto;margin:0;display:flex;gap:6mm;align-items:center;background:${IM.ink};border-color:${IM.ink};color:${IM.bone};padding:6mm}
.qr-kasten.gross .qr{width:32mm;flex:0 0 32mm;padding:2mm}
.qr-kasten.gross .qr-label{color:${IM.lime};margin-top:0}
.qr-kasten.gross .qr-url{font-size:12pt;color:#fff}
.qr-kasten.gross .qr-note{color:${IM.textOnInk};font-size:7.6pt;max-width:105mm}
</style></head>
<body>
${ctx.seiten.join("\n")}
</body></html>`;
}

// ── Orchestrierung ───────────────────────────────────────────────────────

/**
 * Postanschrift für das Anschriftfeld.
 *
 * `firma.standort` ist ein Kurzform-Feld und enthält oft nur den Ort
 * ("Dreis-Brück"). Die vollständige Impressumsanschrift steht in
 * `firma.kontakt.adresse`. Deshalb wird in dieser Reihenfolge gesucht und die
 * erste Quelle genommen, die eine zustellbare Adresse ergibt.
 */
function besteAnschrift(profile, input) {
  const quellen = [
    ["firma.kontakt.adresse", profile.firma?.kontakt?.adresse],
    ["marketing-input.company.contact.address", input.company?.contact?.address],
    ["firma.standort", profile.firma?.standort],
  ];
  let letzte = null;
  for (const [feld, wert] of quellen) {
    if (!wert) continue;
    const parsed = parseStandort(wert);
    if (parsed.ok) return { ...parsed, quelle: feld };
    letzte = letzte || { ...parsed, quelle: feld };
  }
  return letzte || { ...parseStandort(null), quelle: null };
}

/**
 * Prüft alle Vorschauseiten: Läuft der fließende Inhalt in den festgetackerten
 * Fußbereich (Auszug-Leiste bzw. QR-Kasten)? Rückgabe je Seite in px, positiv =
 * Überlappung.
 */
async function messeVorschauseiten(page) {
  return page.evaluate(() => {
    const seiten = [...document.querySelectorAll(".page")].slice(1); // Seite 1 hat eigene Messung
    return seiten.map((seite) => {
      const anker = seite.querySelector(".qr-kasten.gross") || seite.querySelector(".seiten-fuss");
      if (!anker) return 0;
      const oben = anker.getBoundingClientRect().top;
      let tiefster = 0;
      for (const el of seite.children) {
        if (el === anker || !el.getBoundingClientRect().height) continue;
        tiefster = Math.max(tiefster, el.getBoundingClientRect().bottom);
      }
      // 20px ≈ 5mm Mindestabstand zum Fußbereich.
      return Math.round(tiefster - oben + 20);
    });
  });
}

function ladeImBrand() {
  return readJson(path.join(here, "im-brand.json"));
}

/** Ergänzt den QA-Report um die Brief-Prüfungen (idempotent). */
function schreibeQa(outDir, { warnungen, checks }) {
  const file = path.join(outDir, "qa", "qa-report.json");
  const report = readJson(file, { status: "needs_review", warnings: [], checks: [] });
  const istBrief = (eintrag) => String(eintrag?.name ?? eintrag).startsWith("Brief:");
  report.warnings = asArray(report.warnings).filter((w) => !istBrief(w)).concat(warnungen);
  report.checks = asArray(report.checks).filter((c) => !istBrief(c)).concat(checks);
  writeJson(file, report);
}

/**
 * Erzeugt Brief-PDF, Nachfass-Mail und Telefonnotiz.
 * `page` ist optional — ohne wird ein eigener Chromium gestartet (CLI-Aufruf).
 */
export async function writeBrief(outDir, page = null, { nurPdf = false } = {}) {
  const slug = path.basename(path.resolve(outDir));
  const briefDir = ensureDir(path.join(outDir, "brief"));
  const profile = readJson(path.join(outDir, "ci-profile.json"));
  const input = readJson(path.join(outDir, "strategy", "marketing-input.json"));
  const pkg = readJson(path.join(outDir, "marketing-package.json"));
  const manifest = readJson(path.join(outDir, "rendered", "render-manifest.json"), { social: [], cards: [] });
  const imBrand = ladeImBrand();
  const window = readLeadWindow(outDir);

  const firmenName = input.company?.name || profile.firma?.name || slug;
  const kurzName = input.company?.short_name || firmenName;
  const url = `${LANDING_BASE.replace(/\/+$/, "")}/${slug}`;

  // Empfänger + Anschrift.
  const { person: empfaenger, weitere } = pickEmpfaenger(profile.firma?.personen);
  const adresse = besteAnschrift(profile, input);

  // Text: entweder frisch generieren oder aus brief.json übernehmen.
  const textFile = path.join(briefDir, "brief.json");
  let dokument;
  if (nurPdf) {
    if (!fs.existsSync(textFile)) {
      throw new Error(`--nur-pdf verlangt eine vorhandene ${textFile}. Erst ohne Flag laufen lassen.`);
    }
    dokument = readJson(textFile);
    console.log("  ▶ Brieftext aus brief/brief.json übernommen (kein API-Call).");
  } else {
    const { validate } = createValidator(path.join(here, "schemas", "brief.schema.json"));
    const { brief, verworfen, model } = await generateBriefText({
      profile, input, pkg, imBrand,
      empfaenger,
      url,
      gueltigBis: window.gueltig_bis_de,
      schema: readJson(path.join(here, "schemas", "brief.schema.json")),
      validate: (data, label) => assertValid(data, validate, label),
    });
    dokument = {
      meta: {
        erstellt_am: window.erstellt_am,
        gueltig_bis: window.gueltig_bis,
        gueltig_bis_de: window.gueltig_bis_de,
        url,
        slug,
        modell: model,
        hinweis: "Anrede und Anschrift dürfen hier von Hand korrigiert werden. Danach: node brief.js <ordner> --nur-pdf",
      },
      empfaenger: empfaenger
        ? { name: empfaenger.name, funktion: empfaenger.funktion || null, quelle_url: empfaenger.quelle_url || null }
        : null,
      weitere_personen: weitere.map((p) => ({ name: p.name, funktion: p.funktion || null })),
      anschrift: {
        firma: firmenName,
        zusatz: empfaenger ? null : "z. H. der Geschäftsführung",
        strasse: adresse.strasse,
        plz_ort: adresse.plz_ort,
        vollstaendig: adresse.ok,
        hinweis: adresse.grund,
      },
      text: brief,
      verworfen,
    };
    writeJson(textFile, dokument);
  }

  const text = dokument.text;
  const anschrift = dokument.anschrift;

  // ── Bildmaterial ───────────────────────────────────────────────────────
  const renderedDir = path.join(outDir, "rendered");
  const motive = pickVorschauMotive(manifest.social)
    .map((entry) => ({ ...entry, src: dataUri(renderedDir, entry.file) }))
    .filter((entry) => entry.src);

  const druckstuecke = [
    manifest.print?.briefbogen?.preview && { titel: "Briefbogen", meta: "A4 · direkt beschreibbar", src: dataUri(renderedDir, manifest.print.briefbogen.preview) },
    manifest.print?.rechnung?.preview && { titel: "Rechnungsvorlage", meta: "A4 · Muster mit Pflichtangaben", src: dataUri(renderedDir, manifest.print.rechnung.preview) },
    manifest.flyer?.preview && { titel: "Flyer", meta: "A4 · druckfähig", src: dataUri(renderedDir, manifest.flyer.preview) },
    manifest.cards?.[0]?.front && { titel: `Visitenkarte · ${manifest.cards[0].person}`, meta: "85 × 55 mm · Vorder- und Rückseite", src: dataUri(renderedDir, manifest.cards[0].front) },
  ].filter((d) => d && d.src);

  const deckVorschau = manifest.deck?.tocPreview ? dataUri(renderedDir, manifest.deck.tocPreview) : null;

  // Kanalkarten aus der Strategie — dieselbe Dreiteilung wie Motive und Plan.
  const kanaele = asArray(pkg.strategy?.recommended_channels)
    .filter((k) => k?.channel)
    .slice(0, 3)
    .map((k) => ({ channel: k.channel, role: k.role || k.rationale || "", frequency: k.frequency || k.cadence || null }));

  // Motive in der Reihenfolge der Kanalkarten: Spalte 1 oben = Spalte 1 unten.
  const kanalRang = new Map(kanaele.map((k, i) => [k.channel, i]));
  motive.sort((a, b) => (kanalRang.get(a.platform) ?? 9) - (kanalRang.get(b.platform) ?? 9));

  // Contentplan: die erste Woche zeigen, der Rest wartet online.
  const planGesamt = asArray(pkg.content_plan).length;
  const planAuszug = asArray(pkg.content_plan).slice(0, 6);

  const empfehlungenGesamt = asArray(pkg.seo?.recommendations).length;
  const empfehlungen = asArray(pkg.seo?.recommendations)
    .slice()
    .sort((a, b) => (a.priority === "hoch" ? -1 : 0) - (b.priority === "hoch" ? -1 : 0))
    .slice(0, 4);

  const zahlen = {
    motiveGesamt: asArray(manifest.social).length,
    planGesamt,
    empfehlungenGesamt,
    folien: manifest.deck?.slides || null,
  };

  // asset_selection.logo ist je nach Pipeline-Stand ein Pfad oder ein
  // Asset-Objekt aus Schema V2 — beide Formen auflösen.
  const alsPfad = (wert) => (typeof wert === "string" ? wert : wert?.pfad || null);
  const kundenLogoPfad = alsPfad(input.asset_selection?.logo_hell) || alsPfad(input.asset_selection?.logo);
  const kundenLogoSrc = dataUri(outDir, kundenLogoPfad);

  const qrData = await QRCode.toDataURL(url, { margin: 1, width: 600, errorCorrectionLevel: "M" });
  const imLogoInline = `<span class="im-mark-sm">IM</span>`;

  const baueHtml = (fs, mitDeck) => buildBriefHtml({
    firmenName,
    fs,
    seiten: [
      seite1({
        text, empfaenger: dokument.empfaenger, adresse: anschrift, firmenName, imBrand,
        kundenLogo, qrData, url, window, datum: formatDateDe(window.erstellt_am),
      }),
      seiteSocial({ text, kurzName, kanaele, motive, plan: planAuszug, zahlen, qrData, url, imLogoInline }),
      seiteDruck({ kurzName, druckstuecke, qrData, url, imLogoInline }),
      seiteSeo({
        text, kurzName, seo: pkg.seo, empfehlungen, zahlen,
        deckVorschau: mitDeck ? deckVorschau : null,
        qrData, url, window, imLogoInline,
      }),
    ],
  });

  // ── Rendern ────────────────────────────────────────────────────────────
  let browser = null;
  let ownPage = page;
  if (!ownPage) {
    browser = await chromium.launch({ headless: true });
    ownPage = await browser.newPage();
  }
  // Das Kundenlogo steht auf Seite 1 auf weißem Grund. Ist es für dunkle
  // Header gezeichnet, muss es hier als dunkle Silhouette laufen.
  const logoTon = await analyseLogoTon(ownPage, kundenLogoSrc);
  const kundenLogo = kundenLogoSrc
    ? { src: kundenLogoSrc, filter: logoTon.dunkeln ? "brightness(0)" : "none" }
    : null;

  const pdfFile = path.join(briefDir, `brief-${slug}.pdf`);
  let html;
  let ueberlauf = null;
  let ueberlaufVorschau = [];
  let mitDeck = Boolean(deckVorschau);
  try {
    // Der Brieftext muss auf Seite 1 bleiben — ein abgeschnittener Gruß oder
    // eine fehlende Unterschriftszeile fällt beim Druck sofort auf. Die
    // Schriftgröße wird deshalb so weit reduziert, bis der Text sicher über
    // dem Fußbereich endet.
    let fontPt = 10.4;
    for (const kandidat of [10.4, 10.1, 9.8, 9.5, 9.2, 9]) {
      fontPt = kandidat;
      html = baueHtml(fontPt, mitDeck);
      await ownPage.setContent(html, { waitUntil: "load" });
      await ownPage.evaluate(() => document.fonts?.ready).catch(() => {});
      ueberlauf = await ownPage.evaluate(() => {
        const text = document.querySelector(".brieftext");
        const fuss = document.querySelector(".brieffuss");
        return Math.round(text.getBoundingClientRect().bottom - fuss.getBoundingClientRect().top);
      });
      if (ueberlauf <= -12) break; // ≥ ~3mm Luft zum Fuß
    }

    // Vorschauseiten: Fußleiste und QR-Kasten kleben am Seitenfuß. Läuft der
    // Inhalt in sie hinein, fliegt zuerst die Deck-Vorschau — sie ist das
    // entbehrlichste Element, der Handlungsaufruf nicht.
    ueberlaufVorschau = await messeVorschauseiten(ownPage);
    if (Math.max(...ueberlaufVorschau) > 0 && mitDeck) {
      mitDeck = false;
      html = baueHtml(fontPt, mitDeck);
      await ownPage.setContent(html, { waitUntil: "load" });
      await ownPage.evaluate(() => document.fonts?.ready).catch(() => {});
      ueberlaufVorschau = await messeVorschauseiten(ownPage);
    }

    writeText(path.join(briefDir, `brief-${slug}.html`), html);
    await ownPage.pdf({ path: pdfFile, format: "A4", printBackground: true });
    // Vorschau der ersten Seite (Sichtkontrolle ohne PDF-Viewer).
    await ownPage.setViewportSize({ width: 794, height: 1123 });
    await ownPage.screenshot({ path: path.join(briefDir, "brief-seite1.png"), clip: { x: 0, y: 0, width: 794, height: 1123 } });
  } finally {
    if (browser) {
      await ownPage.close();
      await browser.close();
    }
  }

  // ── Begleitmaterial ────────────────────────────────────────────────────
  writeText(
    path.join(briefDir, "nachfass-mail.txt"),
    `An: ${dokument.empfaenger?.name || "Geschäftsführung"} · ${firmenName}\n` +
    `Betreff: ${text.nachfass_mail.betreff}\n\n${text.nachfass_mail.text}\n\n` +
    `--\n${imBrand.person.name} · ${imBrand.person.role}\n${imBrand.person.email}${imBrand.person.phone ? ` · ${imBrand.person.phone}` : ""}\n${imBrand.brand.website}\n`
  );

  writeText(
    path.join(briefDir, "telefonnotiz.md"),
    `# Telefonnotiz — ${firmenName}\n\n` +
    `- **Ansprechperson:** ${dokument.empfaenger?.name || "unbekannt"}${dokument.empfaenger?.funktion ? ` (${dokument.empfaenger.funktion})` : ""}\n` +
    `- **Telefon Firma:** ${input.company?.contact?.phone || "— (nicht auf der Website gefunden)"}\n` +
    `- **Landingpage:** ${url}\n` +
    `- **Abrufbar bis:** ${window.gueltig_bis_de}\n` +
    `- **Brief erstellt:** ${formatDateDe(window.erstellt_am)}\n` +
    `${dokument.weitere_personen?.length ? `- **Weitere Entscheider:** ${dokument.weitere_personen.map((p) => `${p.name}${p.funktion ? ` (${p.funktion})` : ""}`).join(", ")}\n` : ""}` +
    `\n## Einstieg\n\n${text.telefonnotiz.aufhaenger}\n\n## Gesprächspunkte\n\n` +
    text.telefonnotiz.gespraechspunkte.map((p) => `- ${p}`).join("\n") + "\n"
  );

  // ── QA ─────────────────────────────────────────────────────────────────
  const warnungen = [];
  const checks = [
    { name: "Brief: Anschrift vollständig", passed: Boolean(anschrift.strasse && anschrift.plz_ort), details: anschrift.hinweis || `${anschrift.strasse}, ${anschrift.plz_ort}` },
    { name: "Brief: Anrede", passed: text.anrede.sicherheit === "sicher", details: `${text.anrede.zeile} — ${text.anrede.begruendung}` },
    { name: "Brief: Vorschau-Motive", passed: motive.length === 3, details: `${motive.length} Motiv(e) auf Seite 2.` },
    { name: "Brief: Seite 1 passt", passed: ueberlauf <= -12, details: `Abstand Brieftext zum Fußbereich: ${Math.round(-ueberlauf / 3.78)} mm.` },
    {
      name: "Brief: Vorschauseiten passen",
      passed: ueberlaufVorschau.every((v) => v <= 0),
      details: ueberlaufVorschau.map((v, i) => `S${i + 2}: ${v <= 0 ? "ok" : `${Math.round(v / 3.78)} mm Überlauf`}`).join(", ") +
        (mitDeck ? "" : " (Deck-Vorschau weggelassen)"),
    },
  ];
  for (const [i, v] of ueberlaufVorschau.entries()) {
    if (v > 0) warnungen.push(`Brief: Inhalt auf Seite ${i + 2} reicht in den Fußbereich (${Math.round(v / 3.78)} mm) — kürzen.`);
  }
  if (ueberlauf > -12) {
    warnungen.push("Brief: Der Brieftext reicht bis in den Fußbereich von Seite 1 — Text kürzen oder Absatz streichen.");
  }
  if (!anschrift.strasse || !anschrift.plz_ort) {
    warnungen.push(`Brief: Anschrift unvollständig (${anschrift.hinweis}) — im PDF rot markiert, vor dem Druck ergänzen.`);
  }
  if (text.anrede.sicherheit !== "sicher") {
    warnungen.push(`Brief: Anrede "${text.anrede.zeile}" ist unsicher (${text.anrede.begruendung}) — vor dem Druck prüfen.`);
  }
  if (dokument.empfaenger && dokument.weitere_personen?.length) {
    warnungen.push(`Brief: weitere Entscheider im Impressum (${dokument.weitere_personen.map((p) => p.name).join(", ")}) — Brief geht an ${dokument.empfaenger.name}.`);
  }
  if (!dokument.empfaenger) {
    const gefunden = dokument.weitere_personen?.length
      ? ` Im Impressum stehen nur: ${dokument.weitere_personen.map((p) => `${p.name}${p.funktion ? ` (${p.funktion})` : ""}`).join(", ")}.`
      : "";
    warnungen.push(`Brief: keine Person mit Entscheider-Funktion gefunden — Anrede "Sehr geehrte Damen und Herren", Anschrift z.H. der Geschäftsführung.${gefunden}`);
  }
  for (const eintrag of asArray(dokument.verworfen)) warnungen.push(`Brief: ${eintrag}`);
  schreibeQa(outDir, { warnungen, checks });

  // ── Ausgabe ────────────────────────────────────────────────────────────
  console.log(`  ➜ Brief: ${pdfFile}`);
  console.log("");
  console.log("  ┌──────────────────────────────────────────────────────────────────┐");
  console.log("  │  ERST PUSHEN, DANN DRUCKEN                                       │");
  console.log("  └──────────────────────────────────────────────────────────────────┘");
  console.log(`  Der Brief nennt ${url}`);
  console.log(`  Dieser Link ist erst erreichbar, wenn output/${slug}/landing/ als`);
  console.log(`  /${slug}/ im Website-Repo liegt und deployed ist.`);
  console.log(`  Zugesagt bis: ${window.gueltig_bis_de} (${window.tage} Tage ab ${formatDateDe(window.erstellt_am)}).`);
  if (warnungen.length) {
    console.log("");
    for (const warnung of warnungen) console.log(`  ⚠ ${warnung}`);
  }
  console.log("");

  return {
    pdf: `brief/brief-${slug}.pdf`,
    html: `brief/brief-${slug}.html`,
    preview: "brief/brief-seite1.png",
    mail: "brief/nachfass-mail.txt",
    notiz: "brief/telefonnotiz.md",
    url,
    gueltig_bis: window.gueltig_bis,
  };
}

// CLI-Einstieg
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2];
  if (!outDir) {
    console.error("Nutzung: node brief.js output/<firmen-slug> [--nur-pdf]");
    process.exit(1);
  }
  writeBrief(outDir, null, { nurPdf: process.argv.includes("--nur-pdf") }).catch((error) => {
    console.error("Brief fehlgeschlagen:", error.message);
    if (error.validationErrors) console.error(JSON.stringify(error.validationErrors, null, 2));
    process.exit(1);
  });
}
