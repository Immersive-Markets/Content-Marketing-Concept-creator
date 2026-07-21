/**
 * lib/content-sections.js — geteilte HTML-Fragmente für die inhaltlichen
 * Abschnitte (Kanalstrategie, Content-Schwerpunkte, Contentplan, SEO/GEO,
 * Empfehlungen). Genutzt vom Starter-Kit-Report (render.js) UND vom
 * „Handlungsempfehlungen"-Abschnitt der Landingpage (landing.js).
 *
 * Reine String-Builder ohne I/O. Die konkreten Farben/Radien liefert das
 * jeweilige Stylesheet über dieselben Klassennamen (metric, pillar, table-wrap,
 * pill, rec-head, tag) — so tragen Report (Kunden-CI) und Landing (IM-Branding)
 * dieselbe Struktur in unterschiedlichem Look.
 */

import { escapeHtml } from "./text.js";
import { asArray } from "./io.js";

const esc = escapeHtml;
const SEO_STATUS_LABEL = { ok: "OK", teilweise: "Teilweise", fehlt: "Fehlt" };

/** Empfohlene Kanalstrategie → .metric-Karten. */
export function channelCards(pkg) {
  return asArray(pkg.strategy?.recommended_channels).map((item) =>
    `<div class="metric"><span>Priorität ${esc(String(item.priority))}</span><strong>${esc(item.channel)}</strong><p>${esc(item.role)}</p></div>`
  ).join("");
}

/** Content-Schwerpunkte → .pillar-Karten. */
export function pillarCards(pkg) {
  return asArray(pkg.strategy?.content_pillars).map((pillar) =>
    `<div class="pillar"><strong>${esc(pillar.name)}</strong><p>${esc(pillar.purpose)}</p></div>`
  ).join("");
}

/** 4-Wochen-Contentplan → Tabellenzeilen (ohne <table>-Hülle). */
export function planRows(pkg) {
  return asArray(pkg.content_plan).map((item) =>
    `<tr><td>${esc(item.date)}</td><td>${esc(item.platform)}</td><td>${esc(item.topic)}</td><td>${esc(item.format)}</td><td>${esc(item.cta)}</td></tr>`
  ).join("");
}

/** SEO/GEO-Scorecard → Tabellenzeilen (ohne <table>-Hülle). */
export function seoRows(pkg) {
  return asArray(pkg.seo?.checks).map((c) =>
    `<tr><td>${esc(c.label)}</td><td><span class="pill pill-${esc(c.status)}">${esc(SEO_STATUS_LABEL[c.status] || c.status)}</span></td><td>${esc(c.details)}</td></tr>`
  ).join("");
}

/** SEO/GEO-Empfehlungen → .pillar-Karten mit Prioritäts-/Kategorie-Pille. */
export function seoRecs(pkg) {
  return asArray(pkg.seo?.recommendations).map((r) =>
    `<div class="pillar"><div class="rec-head"><span class="pill pill-prio-${esc(r.priority)}">Priorität ${esc(r.priority)}</span><span class="tag">${r.category === "geo" ? "KI-Sichtbarkeit" : "SEO"}</span></div><strong>${esc(r.title)}</strong><p>${esc(r.description)}</p></div>`
  ).join("");
}
