/**
 * landing.js — Upload-fertige Kunden-Landingpage: output/<slug>/landing/.
 *
 * One-Pager im Immersive-Markets-Branding (Absender), der das Konzept für
 * genau einen Kunden präsentiert: Begrüßung, Deck-Vorschau (Screenshot der
 * Inhalt-Folie, verlinkt aufs PDF), Download-Bereich mit Sammel-ZIP,
 * Analyse und Kontakt-CTA (inkl. Pricing). Links ein mitwanderndes, klickbares
 * Inhaltsverzeichnis (Scroll-Spy). Alle referenzierten Dateien werden in den
 * Ordner KOPIERT — er lässt sich unverändert bei jedem Hoster ablegen
 * (z.B. Astro public/<slug>/).
 *
 * Kundendokument-Regel: keine Freigabe-/Entwurfs-Hinweise.
 */

import fs from "node:fs";
import path from "node:path";
import archiver from "archiver";
import { writeText, emptyDir, ensureDir, asArray } from "./lib/io.js";
import { readLeadWindow } from "./lib/lead-window.js";
import { escapeHtml } from "./lib/text.js";
import { channelCards, pillarCards, planRows, seoRows, seoRecs } from "./lib/content-sections.js";
import { IM, IM_PRICING } from "./deck-slides.js";

const esc = escapeHtml;

/** Web-Variante der Startseite (absolute Pfade). deploy.js macht daraus index.html. */
export const WEB_INDEX = "index.web.html";

/**
 * Macht aus einem landing-relativen Pfad einen server-absoluten Pfad.
 * Ohne das brechen alle Assets, sobald die Seite ohne abschließenden Slash
 * ausgeliefert wird (/eg-plastic-de statt /eg-plastic-de/): der Browser löst
 * relative Pfade dann gegen die Domain-Root auf.
 *
 * Leerer basePath = Pfade bleiben relativ. Das ist die Variante für die lokale
 * Vorschau per Doppelklick (file://), wo absolute Pfade auf die Platten-Wurzel
 * zeigen würden.
 */
function makeUrl(base) {
  const clean = String(base || "").replace(/^\/+|\/+$/g, "");
  if (!clean) return (rel) => rel;
  const prefix = `/${clean}/`;
  return (rel) => (!rel || /^([a-z]+:|\/|#)/i.test(rel) ? rel : prefix + rel.replace(/^\.?\//, ""));
}

function downloadCard(url, file, title, meta, thumb = null, wide = false) {
  const preview = thumb
    ? `<img${wide ? ' class="wide"' : ""} src="${esc(url(thumb))}" alt="${esc(title)}" loading="lazy">`
    : `<div class="doc-icon">PDF</div>`;
  return `<a class="dl-card" href="${esc(url(file))}" download>${preview}<div class="dl-meta"><strong>${esc(title)}</strong><span>${esc(meta)}</span></div></a>`;
}

export function buildLandingHtml({ pkg, input, imBrand, files, leadWindow = null, basePath = "" }) {
  const url = makeUrl(basePath);
  const short = input.company.short_name;
  const person = imBrand.person;
  const mailto = `mailto:${person.email}?subject=${encodeURIComponent(`Marketingkonzept ${short}`)}`;
  const bookingUrl = imBrand.brand?.booking_url || mailto;

  // ── Deck: Screenshot der Inhalt-Folie, klickbar → PDF (kein iframe mehr). ──
  const deckSection = files.deck ? `
<section id="deck">
  <div class="wrap">
    <div class="kicker">DAS KONZEPT ALS PRÄSENTATION</div>
    <h2>Ihr professionelles Marketingkonzept</h2>
    <p class="lead">${files.deck.slides} Folien — Status quo, Ziele, Kanalstrategie, Contentplan und fertige Beispielposts im ${esc(short)}-Branding. Als PDF mitnehmen.</p>
    ${files.deck.tocPreview
      ? `<a class="deck-preview" href="${esc(url(files.deck.pdf))}" download><img src="${esc(url(files.deck.tocPreview))}" alt="Marketingkonzept ${esc(short)} — Vorschau"><span class="deck-preview-hint">Als PDF öffnen ↓</span></a>`
      : `<div class="deck-frame"><iframe src="${esc(url(files.deck.html))}" title="Marketingkonzept ${esc(short)}" allowfullscreen loading="lazy"></iframe></div>`}
    <a class="btn" href="${esc(url(files.deck.pdf))}" download>Deck als PDF herunterladen</a>
  </div>
</section>` : "";

  const socialCards = (files.social || []).map((entry) =>
    `<a class="dl-card" href="${esc(url(entry.file))}" download><img src="${esc(url(entry.file))}" alt="${esc(entry.id)}" loading="lazy"><div class="dl-meta"><strong>${esc(entry.platform)}</strong><span>${esc(entry.headline)}</span></div></a>`
  ).join("");
  const cardCards = (files.cards || []).map((entry) =>
    `${downloadCard(url, entry.front, `Visitenkarte · ${entry.person}`, "Vorderseite · PNG", entry.front, true)}${downloadCard(url, entry.back, `Visitenkarte · ${entry.person}`, "Rückseite · PNG", entry.back, true)}`
  ).join("");
  const printCards = files.print
    ? downloadCard(url, files.print.briefbogen.pdf, "Briefbogen", "A4 · PDF", files.print.briefbogen.preview) +
      downloadCard(url, files.print.rechnung.pdf, "Rechnungsvorlage", "A4 · Muster · PDF", files.print.rechnung.preview)
    : "";
  const flyerCard = asArray(files.flyer)
    .map((f) => downloadCard(url, f.pdf, `Flyer · ${f.titel}`, "A5 · druckfähig · PDF", f.preview))
    .join("");
  const deckPdfCard = files.deck ? downloadCard(url, files.deck.pdf, "Marketingkonzept", `${files.deck.slides} Folien · PDF`) : "";

  const zipBtn = files.zip
    ? `<a class="btn" href="${esc(url(files.zip))}" download>Alles als ZIP herunterladen</a>`
    : "";

  // ── Analyse: Inhalte des Starter-Kits, gleiche Aufteilung. ──
  const hasStrategy = pkg.strategy && (pkg.strategy.recommended_channels?.length || pkg.strategy.content_pillars?.length);
  const hasPlan = pkg.content_plan?.length;
  const hasSeo = !!pkg.seo;
  const recIntro = pkg.strategy?.executive_summary || "";
  const contentBlock = (hasStrategy || hasPlan) ? `
    <div class="rec-group">
      ${pkg.strategy?.recommended_channels?.length ? `<h3>Empfohlene Kanalstrategie</h3><div class="grid">${channelCards(pkg)}</div>` : ""}
      ${pkg.strategy?.content_pillars?.length ? `<h3>Content-Schwerpunkte</h3><div class="grid">${pillarCards(pkg)}</div>` : ""}
      ${hasPlan ? `<h3>4-Wochen-Contentplan</h3><div class="table-wrap"><table><thead><tr><th>Datum</th><th>Kanal</th><th>Thema</th><th>Format</th><th>CTA</th></tr></thead><tbody>${planRows(pkg)}</tbody></table></div>` : ""}
    </div>` : "";
  const seoBlock = hasSeo ? `
    <div class="rec-group">
      <h3>SEO &amp; KI-Sichtbarkeit (GEO)</h3>
      ${pkg.seo.summary ? `<p class="lead">${esc(pkg.seo.summary)}</p>` : ""}
      ${pkg.seo.checks?.length ? `<div class="table-wrap"><table><thead><tr><th>Check</th><th>Status</th><th>Befund</th></tr></thead><tbody>${seoRows(pkg)}</tbody></table></div>` : ""}
      ${pkg.seo.recommendations?.length ? `<h3>Empfehlungen</h3><div class="grid">${seoRecs(pkg)}</div>` : ""}
    </div>` : "";
  const recommendationsSection = (contentBlock || seoBlock) ? `
<section id="recommendations">
  <div class="wrap">
    <div class="kicker">SO GEHT ES WEITER</div>
    <h2>Analyse</h2>
    ${recIntro ? `<p class="lead">${esc(recIntro)}</p>` : ""}
    ${contentBlock}
    ${seoBlock}
  </div>
</section>` : "";

  // Pricing (3 Pakete) — dieselbe Quelle wie die Deck-Pricing-Folie.
  const p = IM_PRICING;
  const pricingBlock = `
    <div class="pricing">
      <div class="price-card price-concept">
        <div class="price-name">${esc(p.concept.label)}</div>
        <div class="price-amount">${esc(p.concept.price)} <span>einmalig</span></div>
        <p class="price-note">${esc(p.concept.note)}</p>
      </div>
      ${p.plans.map((plan) => `<div class="price-card${plan.highlight ? " highlight" : ""}">${plan.highlight ? '<div class="price-badge">Empfehlung</div>' : ""}<div class="price-name">${esc(plan.name)}</div><div class="price-amount">${esc(plan.price)} <span>${esc(plan.unit)}</span></div><ul class="price-feats">${plan.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></div>`).join("")}
    </div>
    <div class="price-terms">${esc(p.terms)}</div>`;

  const linkedinRow = person.linkedin ? `<a href="https://${esc(person.linkedin.replace(/^https?:\/\//, ""))}">${esc(person.linkedin.replace(/^https?:\/\//, ""))}</a>` : "";
  const phoneRow = person.phone ? `<a href="tel:${esc(person.phone.replace(/[^+\d]/g, ""))}">${esc(person.phone)}</a>` : "";

  // Inhaltsverzeichnis-Einträge (nur vorhandene Abschnitte).
  const tocLinks = [
    files.deck ? ["deck", "Marketingkonzept"] : null,
    ["downloads", "Ihre Assets"],
    recommendationsSection ? ["recommendations", "Analyse"] : null,
    ["contact", "Kontakt"],
  ].filter(Boolean);
  const tocNav = `<nav class="toc">
    <a class="toc-brand" href="https://www.immersive-markets.de" target="_blank" rel="noopener"><div class="im-mark">IM</div></a>
    ${tocLinks.map(([id, label]) => `<a href="#${id}" data-toc="${id}">${esc(label)}</a>`).join("\n    ")}
  </nav>`;
  const tocIds = JSON.stringify(tocLinks.map(([id]) => id));

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Marketingkonzept ${esc(short)} · ${esc(imBrand.brand.name)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700&family=Archivo+Expanded:wght@700;800;900&family=Martian+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--ink:${IM.ink};--lime:${IM.lime};--moss:${IM.moss};--bone:${IM.bone};--line:${IM.line};
--fx:'Archivo Expanded',sans-serif;--fb:'Archivo',sans-serif;--fm:'Martian Mono',ui-monospace,monospace}
*{margin:0;box-sizing:border-box}
body{font-family:var(--fb);background:var(--bone);color:var(--ink);-webkit-font-smoothing:antialiased}
.wrap{max-width:1180px;margin:auto;padding:0 24px}
section{padding:88px 0}
.kicker{font-family:var(--fm);font-size:14px;letter-spacing:.24em;color:var(--moss);margin-bottom:18px;text-transform:uppercase}
h2{font-family:var(--fx);font-weight:800;font-size:clamp(30px,4.5vw,52px);line-height:1;text-transform:uppercase;letter-spacing:-.01em;margin-bottom:18px}
.lead{font-size:19px;line-height:1.55;max-width:820px;color:#3a3a35}
.btn{display:inline-block;margin-top:26px;padding:15px 26px;background:var(--ink);color:var(--lime);font-family:var(--fx);font-weight:700;font-size:15px;text-transform:uppercase;letter-spacing:.06em;text-decoration:none}
.btn:hover{background:var(--moss);color:var(--bone)}
/* Inhaltsverzeichnis (mitwandernd, Scroll-Spy) */
.toc{position:fixed;top:0;left:0;height:100vh;width:236px;background:var(--ink);color:#c8c9bf;display:flex;flex-direction:column;gap:4px;padding:38px 26px;z-index:50}
.toc .toc-brand{display:block;margin-bottom:34px}
.toc .im-mark{width:46px;height:46px;background:var(--lime);color:var(--ink);font-family:var(--fx);font-weight:800;font-size:20px;display:flex;align-items:center;justify-content:center}
.toc a{font-family:var(--fx);font-weight:700;font-size:14px;text-transform:uppercase;letter-spacing:.04em;color:#8f9182;text-decoration:none;padding:12px 14px;border-left:3px solid transparent;transition:color .12s,border-color .12s}
.toc a:hover{color:var(--bone)}
.toc a.active{color:var(--lime);border-left-color:var(--lime);background:rgba(201,242,74,.07)}
.main{}
@media(min-width:1100px){.main{margin-left:236px}}
@media(max-width:1099px){.toc{display:none}}
header{background:var(--ink);color:var(--bone);padding:110px 0 96px;position:relative;overflow:hidden}
header .glow{position:absolute;top:0;right:0;width:40%;height:100%;background:linear-gradient(90deg,transparent,rgba(201,242,74,.05))}
.brandline{display:flex;align-items:center;gap:14px;margin-bottom:64px}
.im-mark{width:52px;height:52px;background:var(--lime);color:var(--ink);font-family:var(--fx);font-weight:800;font-size:22px;display:flex;align-items:center;justify-content:center}
.brandname{font-family:var(--fx);font-weight:700;font-size:18px;letter-spacing:.14em;line-height:1.1}
header .kicker{color:var(--lime)}
h1{font-family:var(--fx);font-weight:900;font-size:clamp(40px,7vw,96px);line-height:.95;text-transform:uppercase;letter-spacing:-.02em}
h1 .signal{background:var(--lime);color:var(--ink);padding:0 .1em}
header .lead{color:#c8c9bf;margin-top:26px}
header .greet{margin-top:44px;border-top:1px solid #2b2b28;padding-top:24px;display:flex;align-items:center;gap:18px;color:#c8c9bf;font-size:17px}
header .greet strong{color:var(--bone);display:block;font-size:18px}
header img.clogo{height:44px;filter:${files.logoFilter ?? "brightness(0) invert(1)"};margin-left:auto;display:block}
header .clogo-platte{margin-left:auto;background:#fff;border-radius:10px;padding:8px 12px;display:inline-flex}
header .clogo-platte img.clogo{margin-left:0}
#deck{background:#fff;border-top:6px solid var(--lime)}
.deck-frame{margin-top:34px;border:1px solid var(--line);background:var(--ink);aspect-ratio:16/9}
.deck-frame iframe{width:100%;height:100%;border:0;display:block}
.deck-preview{display:block;position:relative;margin-top:34px;border:1px solid var(--line);box-shadow:0 20px 50px rgba(17,17,16,.16);line-height:0;transition:transform .12s ease}
.deck-preview:hover{transform:translateY(-3px)}
.deck-preview img{width:100%;display:block}
.deck-preview-hint{position:absolute;right:18px;bottom:18px;background:var(--ink);color:var(--lime);font-family:var(--fx);font-weight:700;font-size:13px;text-transform:uppercase;letter-spacing:.06em;padding:10px 16px;line-height:1}
.dl-grid{margin-top:26px;display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:20px}
.dl-card{background:#fff;border:1px solid var(--line);text-decoration:none;color:var(--ink);display:flex;flex-direction:column;transition:transform .12s ease}
.dl-card:hover{transform:translateY(-3px);border-color:var(--moss)}
.dl-card img{width:100%;aspect-ratio:1/1;object-fit:cover;object-position:top;display:block;border-bottom:1px solid var(--line)}
.dl-card img.wide{aspect-ratio:1050/680;object-fit:contain;background:var(--bone)}
.doc-icon{aspect-ratio:1/1;display:flex;align-items:center;justify-content:center;font-family:var(--fx);font-weight:900;font-size:44px;color:var(--lime);-webkit-text-stroke:1.4px var(--moss);border-bottom:1px solid var(--line);background:var(--bone)}
.dl-meta{padding:16px 18px}
.dl-meta strong{display:block;font-family:var(--fx);font-weight:700;font-size:15px;text-transform:uppercase;line-height:1.2}
.dl-meta span{display:block;font-family:var(--fm);font-size:12px;letter-spacing:.06em;color:var(--moss);margin-top:6px}
h3{font-family:var(--fx);font-weight:700;font-size:20px;text-transform:uppercase;margin:44px 0 4px;letter-spacing:.02em}
/* Analyse */
#recommendations{background:var(--bone);border-top:1px solid var(--line)}
.rec-group{margin-top:20px}
.grid{margin-top:20px;display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.metric,.pillar{background:#fff;border:1px solid var(--line);padding:22px 24px}
.metric span{font-family:var(--fm);font-size:12px;letter-spacing:.08em;color:var(--moss);text-transform:uppercase}
.metric strong{display:block;font-family:var(--fx);font-weight:700;font-size:22px;text-transform:capitalize;margin:6px 0}
.pillar strong{font-family:var(--fx);font-weight:700;font-size:18px}
.metric p,.pillar p{font-size:15px;line-height:1.5;color:#3a3a35;margin-top:8px}
.table-wrap{margin-top:20px;overflow-x:auto;border:1px solid var(--line);background:#fff}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:13px 15px;border-bottom:1px solid var(--line);font-size:14px;line-height:1.4;vertical-align:top}
th{font-family:var(--fm);font-size:12px;letter-spacing:.06em;color:var(--moss);text-transform:uppercase}
.pill{display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;white-space:nowrap}
.pill-ok{background:#e3f6ec;color:#12804a}.pill-teilweise{background:#fdf0dd;color:#a8560a}.pill-fehlt{background:#fde4e4;color:#b02020}
.pill-prio-hoch{background:#fde4e4;color:#b02020}.pill-prio-mittel{background:#fdf0dd;color:#a8560a}.pill-prio-niedrig{background:#e8ecf5;color:#42506e}
.rec-head{display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap}
.tag{font-family:var(--fm);font-size:11px;text-transform:uppercase;letter-spacing:.07em;font-weight:700;color:var(--moss)}
#contact{background:var(--ink);color:var(--bone)}
#contact .kicker{color:var(--lime)}
#contact .lead{color:#c8c9bf}
.contact-rows{margin-top:30px;display:flex;flex-direction:column;gap:12px;font-size:19px}
.contact-rows a{color:var(--bone);text-decoration:none;border-bottom:2px solid var(--lime)}
.contact-rows .label{font-family:var(--fm);font-size:13px;letter-spacing:.14em;color:#8f9182;display:inline-block;width:56px}
#contact h3{color:var(--bone);margin:44px 0 16px}
/* Pricing (Kontakt) */
.pricing{margin-top:26px;display:grid;grid-template-columns:0.85fr 1fr 1fr;gap:20px;align-items:stretch}
.price-card{background:#1b1b19;border:1px solid #2b2b28;padding:28px 26px;display:flex;flex-direction:column}
.price-card.price-concept{border-top:5px solid var(--lime)}
.price-card.highlight{border:2px solid var(--lime)}
.price-badge{display:inline-block;align-self:flex-start;background:var(--lime);color:var(--ink);font-family:var(--fm);font-size:12px;letter-spacing:.08em;font-weight:600;text-transform:uppercase;padding:4px 12px;margin-bottom:12px}
.price-name{font-family:var(--fx);font-weight:700;font-size:16px;text-transform:uppercase;letter-spacing:.02em;line-height:1.15;min-height:42px;color:var(--bone)}
.price-amount{font-family:var(--fx);font-weight:900;font-size:42px;letter-spacing:-.02em;margin:10px 0 4px;color:var(--bone)}
.price-amount span{font-family:var(--fm);font-size:15px;font-weight:400;letter-spacing:.04em;color:#8f9182}
.price-card.highlight .price-amount{color:var(--lime)}
.price-feats{list-style:none;margin:14px 0 0;padding:0;display:flex;flex-direction:column;gap:11px}
.price-feats li{font-size:15px;line-height:1.35;color:#c8c9bf;display:flex;gap:10px}
.price-feats li::before{content:"→";color:var(--lime);font-weight:800;flex:none}
.price-note{font-size:14px;line-height:1.45;color:#c8c9bf;margin-top:6px}
.price-terms{margin-top:18px;font-family:var(--fm);font-size:13px;letter-spacing:.06em;color:#8f9182}
/* Footer (1:1 immersive-markets.de) */
footer{background:var(--ink);color:#8f9182;padding:64px 0 40px;border-top:1px solid #2b2b28}
.footer-grid{display:grid;grid-template-columns:1.4fr 1fr 1fr 1fr;gap:40px}
.footer-brand .fb-link{display:inline-flex;align-items:center;gap:12px;text-decoration:none;color:inherit}
.footer-brand .im-mark{width:44px;height:44px;background:var(--lime);color:var(--ink);font-family:var(--fx);font-weight:800;font-size:19px;display:flex;align-items:center;justify-content:center}
.footer-brand .brandname{color:var(--bone)}
.footer-tagline{font-size:14px;line-height:1.55;color:#8f9182;margin-top:18px;max-width:280px}
.footer-col h4{font-family:var(--fx);font-weight:700;font-size:13px;text-transform:uppercase;letter-spacing:.14em;color:var(--bone);margin-bottom:14px}
.footer-col a{display:block;color:#c8c9bf;text-decoration:none;font-size:15px;padding:6px 0}
.footer-col a:hover{color:var(--lime)}
.footer-copy{font-family:var(--fm);font-size:13px;letter-spacing:.1em;color:#6f7264;margin-top:48px;border-top:1px solid #2b2b28;padding-top:24px}
@media(max-width:860px){.grid{grid-template-columns:1fr}.pricing{grid-template-columns:1fr}.footer-grid{grid-template-columns:1fr 1fr}}
@media(max-width:720px){section{padding:60px 0}header{padding:76px 0 64px}}
</style>
</head>
<body>
${tocNav}
<div class="main">
<header>
  <div class="glow"></div>
  <div class="wrap" style="position:relative">
    <div class="brandline"><div class="im-mark">IM</div><div class="brandname">${esc(imBrand.brand.name.toUpperCase()).replace(/ /, "<br>")}</div></div>
    <div class="kicker">Marketingkonzept für</div>
    <h1>${esc(short)}<br><span class="signal">Sichtbar gemacht.</span></h1>
    <p class="lead">${esc(pkg.pitch?.cover_subtitle || pkg.strategy.executive_summary)}</p>
    <div class="greet">
      <div><strong>${esc(person.name)}</strong>${esc(person.role)} · ${esc(imBrand.brand.name)}</div>
      ${files.logoRel
        ? (files.logoPlatte
            ? `<span class="clogo-platte"><img class="clogo" src="${esc(url(files.logoRel))}" alt="${esc(short)}"></span>`
            : `<img class="clogo" src="${esc(url(files.logoRel))}" alt="${esc(short)}">`)
        : ""}
    </div>
  </div>
</header>
${deckSection}
<section id="downloads">
  <div class="wrap">
    <div class="kicker">ALLES ZUM MITNEHMEN</div>
    <h2>Ihre Assets</h2>
    <p class="lead">Alle Bestandteile des Konzepts als Download — im ${esc(short)}-Branding erstellt und direkt verwendbar.${leadWindow ? ` Diese Seite ist bis zum ${esc(leadWindow.gueltig_bis_de)} abrufbar.` : ""}</p>
    ${zipBtn}
    ${deckPdfCard || flyerCard || printCards ? `<h3>Dokumente</h3><div class="dl-grid">${deckPdfCard}${flyerCard}${printCards}</div>` : ""}
    ${socialCards ? `<h3>Social-Media-Motive</h3><div class="dl-grid">${socialCards}</div>` : ""}
    ${cardCards ? `<h3>Visitenkarten</h3><div class="dl-grid">${cardCards}</div>` : ""}
  </div>
</section>
${recommendationsSection}
<section id="contact">
  <div class="wrap">
    <div class="kicker">NÄCHSTER SCHRITT</div>
    <h2>Sprechen wir darüber</h2>
    <p class="lead">Ein unverbindliches Erstgespräch genügt, um zu sehen, was für ${esc(short)} realistisch drin ist. Ich freue mich darauf.</p>
    <h3>Investition</h3>
    <p class="lead">Dieses Konzept war kostenlos. Die Umsetzung, Veröffentlichung und laufende Neu-Erstellung übernehmen wir zu einer planbaren Monatspauschale — ohne Setup-Kosten, ohne Mindestlaufzeit.</p>
    ${pricingBlock}
    <h3>Kontakt</h3>
    <div class="contact-rows">
      <div><span class="label">MAIL</span><a href="${esc(mailto)}">${esc(person.email)}</a></div>
      ${phoneRow ? `<div><span class="label">TEL</span>${phoneRow}</div>` : ""}
      <div><span class="label">WEB</span><a href="https://${esc(imBrand.brand.website)}">${esc(imBrand.brand.website)}</a></div>
      ${linkedinRow ? `<div><span class="label">IN</span>${linkedinRow}</div>` : ""}
    </div>
    <a class="btn" href="${esc(bookingUrl)}">Gespräch vereinbaren</a>
  </div>
</section>
<footer>
  <div class="wrap footer-grid">
    <div class="footer-brand">
      <a class="fb-link" href="https://www.immersive-markets.de" target="_blank" rel="noopener"><div class="im-mark">IM</div><div class="brandname">IMMERSIVE<br>MARKETS</div></a>
      <p class="footer-tagline">Immersive Markets ist auch die Dachmarke für weitere Projekte.</p>
    </div>
    <div class="footer-col">
      <h4>Angebot</h4>
      <a href="https://www.immersive-markets.de/leistungen" target="_blank" rel="noopener">Leistungen</a>
      <a href="https://www.immersive-markets.de/#preis" target="_blank" rel="noopener">Preis</a>
      <a href="https://www.immersive-markets.de/vorschau" target="_blank" rel="noopener">Marketingpaket anfordern</a>
    </div>
    <div class="footer-col">
      <h4>Rechtliches</h4>
      <a href="https://www.immersive-markets.de/impressum" target="_blank" rel="noopener">Impressum</a>
      <a href="https://www.immersive-markets.de/datenschutz" target="_blank" rel="noopener">Datenschutz</a>
      <a href="https://www.immersive-markets.de/agb" target="_blank" rel="noopener">AGB</a>
    </div>
    <div class="footer-col">
      <h4>Kontakt</h4>
      <a href="https://www.immersive-markets.de/ueber" target="_blank" rel="noopener">Über / Kontakt</a>
      <a href="mailto:info@immersive-markets.de">info@immersive-markets.de</a>
    </div>
  </div>
  <div class="wrap footer-copy">© 2026 Immersive Markets</div>
</footer>
</div>
<script>
(function(){
  var links=[].slice.call(document.querySelectorAll('.toc a'));
  var map={};links.forEach(function(a){map[a.getAttribute('data-toc')]=a;});
  var ids=${tocIds};
  var obs=new IntersectionObserver(function(entries){
    entries.forEach(function(e){
      if(e.isIntersecting){
        links.forEach(function(a){a.classList.remove('active');});
        if(map[e.target.id])map[e.target.id].classList.add('active');
      }
    });
  },{rootMargin:'-45% 0px -50% 0px',threshold:0});
  ids.forEach(function(id){var el=document.getElementById(id);if(el)obs.observe(el);});
})();
</script>
</body>
</html>
`;
}

/** Baut das Sammel-ZIP aus den bereits nach landing/ kopierten Dateien. */
async function buildAssetsZip(landingDir, files, slug) {
  const zipRel = `downloads/assets-${slug}.zip`;
  const zipPath = path.join(landingDir, zipRel);
  const output = fs.createWriteStream(zipPath);
  const archive = archiver("zip", { zlib: { level: 9 } });
  const done = new Promise((resolve, reject) => {
    output.on("close", resolve);
    archive.on("warning", (err) => { if (err.code !== "ENOENT") reject(err); });
    archive.on("error", reject);
  });
  archive.pipe(output);
  const add = (rel, name) => {
    if (!rel) return;
    const abs = path.join(landingDir, rel);
    if (fs.existsSync(abs)) archive.file(abs, { name });
  };
  if (files.deck?.pdf) add(files.deck.pdf, "Dokumente/Marketingkonzept.pdf");
  for (const f of asArray(files.flyer)) add(f.pdf, `Dokumente/Flyer-${f.titel}.pdf`);
  if (files.print) {
    add(files.print.briefbogen.pdf, "Dokumente/Briefbogen.pdf");
    add(files.print.rechnung.pdf, "Dokumente/Rechnungsvorlage.pdf");
  }
  for (const entry of files.social || []) add(entry.file, `Social-Media/${path.basename(entry.file)}`);
  for (const entry of files.cards || []) {
    add(entry.front, `Visitenkarten/${path.basename(entry.front)}`);
    add(entry.back, `Visitenkarten/${path.basename(entry.back)}`);
  }
  await archive.finalize();
  await done;
  return zipRel;
}

/**
 * Baut den landing/-Ordner: index.html + Kopien aller referenzierten Dateien.
 * Gibt den relativen Pfad der index.html zurück (für das Render-Manifest).
 */
export async function writeLanding(outDir, { pkg, input, imBrand, logoFile, logoPlatte = false, logoFilter = "brightness(0) invert(1)", basePath }, renderedFiles) {
  const slug = path.basename(outDir);
  // Alle Asset-Links werden server-absolut (/<slug>/...) geschrieben, damit die
  // Seite auch ohne abschließenden Slash funktioniert.
  const base = basePath || slug;
  const landingDir = emptyDir(path.join(outDir, "landing"));
  const renderedDir = path.join(outDir, "rendered");
  const files = { social: [], cards: [] };

  // Deck: kompletter Ordner (Runtime + Assets + Inhalt-Vorschau), iframe-fähig.
  if (renderedFiles.deck) {
    fs.cpSync(path.join(renderedDir, "deck"), path.join(landingDir, "deck"), { recursive: true });
    files.deck = { ...renderedFiles.deck };
  }

  const downloads = ensureDir(path.join(landingDir, "downloads"));
  const copyDownload = (relSource, targetName) => {
    const source = path.join(renderedDir, relSource);
    if (!fs.existsSync(source)) return null;
    fs.copyFileSync(source, path.join(downloads, targetName));
    return `downloads/${targetName}`;
  };

  // Seit dem A5-Set ist der Flyer eine Liste: je Variante ein eigener Bogen.
  // Ältere Manifeste tragen hier noch ein Einzelobjekt — das wird mitgeführt,
  // damit ein Re-Deploy eines alten Laufs nicht auf die Nase fällt.
  for (const [i, eintrag] of asArray(renderedFiles.flyer).entries()) {
    const flyer = {
      id: eintrag.id ?? `flyer-${i + 1}`,
      titel: eintrag.titel ?? "Flyer",
      pdf: copyDownload(eintrag.pdf, `flyer-${eintrag.id ?? i + 1}.pdf`),
      preview: copyDownload(eintrag.preview, `flyer-${eintrag.id ?? i + 1}.png`),
    };
    (files.flyer ??= []).push(flyer);
  }
  if (renderedFiles.print) {
    files.print = {
      briefbogen: {
        pdf: copyDownload(renderedFiles.print.briefbogen.pdf, "briefbogen-a4.pdf"),
        preview: copyDownload(renderedFiles.print.briefbogen.preview, "briefbogen-preview.png"),
      },
      rechnung: {
        pdf: copyDownload(renderedFiles.print.rechnung.pdf, "rechnung-vorlage-a4.pdf"),
        preview: copyDownload(renderedFiles.print.rechnung.preview, "rechnung-preview.png"),
      },
    };
  }
  for (const entry of renderedFiles.social) {
    const file = copyDownload(entry.file, `social-${path.basename(entry.file)}`);
    if (file) files.social.push({ ...entry, file });
  }
  for (const entry of renderedFiles.cards) {
    const front = copyDownload(entry.front, `visitenkarte-${path.basename(entry.front)}`);
    const back = copyDownload(entry.back, `visitenkarte-${path.basename(entry.back)}`);
    if (front && back) files.cards.push({ person: entry.person, front, back });
  }

  // Kundenlogo für die Begrüßung.
  if (logoFile) {
    const logoSource = path.resolve(outDir, logoFile);
    if (fs.existsSync(logoSource)) {
      const assetsDir = ensureDir(path.join(landingDir, "assets"));
      const target = `logo${path.extname(logoSource)}`;
      fs.copyFileSync(logoSource, path.join(assetsDir, target));
      files.logoRel = `assets/${target}`;
      files.logoPlatte = logoPlatte;
      files.logoFilter = logoFilter;
    }
  }

  // Sammel-ZIP nach dem Kopieren, damit alle Dateien im landing/ liegen.
  files.zip = await buildAssetsZip(landingDir, files, slug);

  // Dasselbe Zeitfenster, das auch im gedruckten Brief steht.
  const leadWindow = readLeadWindow(outDir);
  // Zwei Varianten derselben Seite:
  //   index.html      relative Pfade → lokal per Doppelklick previewbar
  //   index.web.html  absolute Pfade (/<slug>/…) → das, was deploy.js hochlädt;
  //                   funktioniert auch ohne abschließenden Slash in der URL.
  writeText(path.join(landingDir, "index.html"), buildLandingHtml({ pkg, input, imBrand, files, leadWindow }));
  writeText(path.join(landingDir, WEB_INDEX), buildLandingHtml({ pkg, input, imBrand, files, leadWindow, basePath: base }));

  // Kurze Deploy-Anleitung für die Astro-Auslieferung (public/<slug>/).
  writeText(path.join(landingDir, "README-DEPLOY.txt"),
    `Auslieferung dieser Landingpage\n` +
    `==============================\n\n` +
    `Dieser Ordner ist self-contained (nur externe Google-Fonts per <link>).\n` +
    `Er enthält ZWEI Startseiten:\n\n` +
    `  index.html      relative Pfade — nur für die LOKALE Vorschau (Doppelklick).\n` +
    `  ${WEB_INDEX}  absolute Pfade auf /${base}/… — das ist die Web-Version.\n\n` +
    `Einfachster Weg (aus dem Crawler-Repo):\n\n` +
    `    npm run deploy -- output/${slug}\n\n` +
    `Das kopiert den Ordner nach  <WEBSITE_DIR>/public/${slug}/  und macht dort aus\n` +
    `${WEB_INDEX} die index.html (die lokale Vorschau-Version fliegt raus).\n` +
    `WEBSITE_DIR kommt aus der .env des Crawlers oder aus --site <pfad>.\n\n` +
    `Manuell (Drag-and-Drop) für die Astro-Website (GitHub -> Hetzner -> Coolify -> Docker):\n\n` +
    `1. Den GESAMTEN Inhalt dieses Ordners nach  public/${slug}/  der Astro-Site kopieren\n` +
    `   (also public/${slug}/index.html, /deck, /downloads, /assets ...).\n` +
    `2. Dort  ${WEB_INDEX}  in  index.html  umbenennen (die alte ersetzen!) —\n` +
    `   sonst laufen alle Bilder und Downloads ins Leere.\n` +
    `3. Committen & pushen — Coolify baut und deployt automatisch.\n` +
    `4. Erreichbar unter:  https://<deine-domain>/${slug}/\n\n` +
    `WICHTIG: Der gedruckte Akquise-Brief (output/${slug}/brief/) nennt genau diesen\n` +
    `Pfad und sagt zu, dass die Seite bis zum ${leadWindow.gueltig_bis_de} abrufbar ist.\n` +
    `Erst deployen, dann drucken — sonst landet der Brief mit einer 404 beim Empfänger.\n\n` +
    `Kein Astro-Code nötig: Astro serviert alles unter public/ unverändert statisch.\n` +
    `Die Deck-Vorschau ist ein Screenshot, der aufs PDF verlinkt — kein Live-Embed erforderlich.\n`);

  return "landing/index.html";
}
