/**
 * render.js — Stufe 6: Rendert aus marketing-package.json eine HTML-Vorschau,
 * zwölf Social-Motive (1080x1080), A5-Flyer und Visitenkarten-Entwürfe.
 *
 * Arbeitsteilung: Das Creative zeichnet IMMER der HTML-Renderer — Typografie,
 * Logo, Markenfarben und Raster sind damit exakt und reproduzierbar. Das
 * Bildmodell liefert nur noch Fotos für Foto-Archetypen, denen der Crawl-Pool
 * keines hergab (siehe lib/social-image-prompt.js).
 *
 * Template-basiert: Farben und Fonts kommen aus dem CI-Profil. Extrahierte
 * Font-Namen werden als CSS-Font-Stack gesetzt (mit Fallback); erkannte
 * Google-Fonts-Stylesheets werden eingebunden, Font-Dateien werden nicht
 * verteilt.
 *
 * Aufruf: node render.js output/<firmen-slug>
 */

import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { chromium } from "playwright";
import QRCode from "qrcode";
import { readJson, writeText, ensureDir, emptyDir, asArray, dataUri } from "./lib/io.js";
import { slugify, escapeHtml } from "./lib/text.js";
import { layoutMeta } from "./lib/layout.js";
import { artDirection, resolveColorway } from "./lib/art-direction.js";
import { passendeVarianten, A5_PX } from "./flyer-layouts.js";
import { analyseLogoTon } from "./lib/logo-tone.js";
import { channelCards, pillarCards, planRows, seoRows, seoRecs } from "./lib/content-sections.js";
import { SOCIAL_LAYOUTS } from "./social-layouts.js";
import { renderDeck } from "./deck.js";
import { writeLanding } from "./landing.js";
import { writeBrief } from "./brief.js";
import { writeLeadWindow } from "./lib/lead-window.js";
import { generateImage, hasOpenRouterKey, DEFAULT_IMAGE_MODEL } from "./lib/openrouter-image.js";
import { buildBrandBlock, buildPostPrompt } from "./lib/social-image-prompt.js";
import { din5008Css, din5008Seite } from "./lib/din5008.js";

const here = path.dirname(fileURLToPath(import.meta.url));

const IM_BRAND_DEFAULTS = {
  brand: { name: "Immersive Markets", monogram: "IM", claim: "Marketing, das sich rechnet", website: "immersive-markets.de" },
  person: { name: "Felix Binder", role: "Inhaber · Marketing & Design", email: "info@immersive-markets.de", phone: null, address: null, linkedin: null },
  process_steps: null,
};

/** Farben + Fonts aus dem CI-Profil als Render-Theme. */
function themeFromProfile(profile) {
  const colors = profile.visual_identity?.farben || {};
  const typo = profile.visual_identity?.typografie || {};

  const fallback = typo.fallback_stack?.trim() || "Arial, Helvetica, sans-serif";
  const quoteFont = (name) => {
    const clean = String(name).replace(/["']/g, "").trim();
    return clean.includes(",") ? clean : `"${clean}"`;
  };
  const headingFont = typo.headline_font ? `${quoteFont(typo.headline_font)}, ${fallback}` : fallback;
  const bodyFont = typo.body_font ? `${quoteFont(typo.body_font)}, ${fallback}` : fallback;

  // Google-Fonts-Stylesheets aus den erkannten Font-Quellen einbinden
  const googleFontLinks = asArray(typo.font_quellen)
    .filter((src) => /fonts\.googleapis\.com/.test(src) && /^https?:\/\//.test(src))
    .slice(0, 2)
    .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`)
    .join("");

  return {
    primary: colors.primaer?.hex || "#11204b",
    secondary: colors.sekundaer?.hex || colors.primaer?.hex || "#2468c9",
    accent: colors.akzent?.[0]?.hex || "#b8f500",
    // Alle Akzente, nicht nur der erste: akzent[0] liegt manchmal zu nah am
    // Primärton (eps: #005331 auf #007957) und verschwindet dann.
    accents: asArray(colors.akzent).map((a) => a?.hex).filter(Boolean),
    background: colors.hintergrund?.hex || "#f2f3f6",
    text: colors.text?.hex || colors.primaer?.hex || "#1b1b1b",
    headingFont,
    bodyFont,
    fontLinks: googleFontLinks,
  };
}

function logoMarkup(logo, alt, className = "logo") {
  if (!logo) return `<div class="${className} logo-text">${escapeHtml(alt)}</div>`;
  return `<img class="${className}" src="${logo}" alt="${escapeHtml(alt)}">`;
}

// ── Social-Motiv (1080x1080) ─────────────────────────────────────────────

/**
 * Typografischer Gegenpart je Foto-Archetyp.
 *
 * Nur für den Notfall: ein Foto-Archetyp ohne Foto zeigt eine graue Platzhalter-
 * fläche. Der Wechsel wird geloggt und im Report vermerkt — er ist ein sichtbarer
 * Ausweichweg, kein stiller Fallback.
 */
const TYPO_ERSATZ = {
  "photo-full": "type-hero",
  "photo-split": "accent-geometric",
  "photo-frame": "statement-quote",
};

/**
 * Wählt den Archetyp-Renderer aus social-layouts.js. Ein Motiv trägt bewusst
 * kein Plattform-Label mehr — das war ein Render-Artefakt, das keine Agentur
 * ins Creative brennt; der Report labelt jedes Motiv ohnehin.
 */
function socialHtml(post, company, theme, ad, logos, hero, claim) {
  const layout = post.visual?.layout;
  const render = SOCIAL_LAYOUTS[layout];
  if (!render) {
    throw new Error(
      `Post ${post.id}: unbekanntes visual.layout ${JSON.stringify(layout ?? null)}. ` +
      "Paket vermutlich aus einer älteren Version — bitte 'node generate.js <dir>' erneut ausführen."
    );
  }
  // Die Rollen der Firma, überschrieben von dem, was auf DIESER Fläche trägt.
  const palette = { ...ad, ...resolveColorway(post.visual.colorway, ad) };
  // Erst hier steht fest, ob die Fläche hell oder dunkel ist — entsprechend
  // die passende Logo-Fassung. logoPlatte sagt dem Layout, ob die weiße Platte
  // wirklich nötig ist (Raster ohne helle Gegenfassung) oder nicht.
  const aufDunkel = palette.ink === "#ffffff";
  // Die weiße Platte macht den Grund unter dem Logo hell — dann gilt auch die
  // helle Fassung samt hellem Filter. Andernfalls invertieren wir ein weißes
  // Logo auf eine weiße Platte und liefern einen leeren Kasten aus.
  const platte = aufDunkel && theme.logoDarkPlate;
  const aufHellemGrund = !aufDunkel || platte;
  const logo = (aufHellemGrund ? logos.hell : logos.dunkel) ?? logos.hell ?? logos.dunkel;
  return render({
    post, company, claim, theme, logo, hero, ...palette,
    logoFilter: aufHellemGrund ? theme.logoOnLight : theme.logoOnDark,
    logoPlatte: platte,
    // Beide Fassungen mitgeben: Foto-Layouts setzen ihre Marke auf den Scrim
    // (dunkler Grund), auch wenn die Fläche darunter hell ist.
    logos,
  });
}

// ── Visitenkarte (85x55mm-Proportion, 1050x680) ──────────────────────────

function businessCardFrontHtml(card, theme, logo) {
  return `<!doctype html><html><head><meta charset="utf-8">${theme.fontLinks}<style>
*{box-sizing:border-box}html,body{margin:0;width:1050px;height:680px;overflow:hidden;font-family:${theme.bodyFont};background:#fff;color:${theme.text}}
.card{width:1050px;height:680px;padding:72px 78px;position:relative;background:linear-gradient(120deg,#fff 0 66%,${theme.background} 66%)}
.accent{position:absolute;left:0;top:0;width:22px;height:680px;background:${theme.accent}}
.brand{position:absolute;right:70px;top:60px}.logo{max-width:125px;max-height:95px;filter:${theme.logoOnLight}}.logo-text{font-size:26px;font-weight:800;color:${theme.primary}}
.person{position:absolute;left:78px;bottom:210px}.name{font-family:${theme.headingFont};font-size:58px;line-height:1.02;letter-spacing:-.02em;margin:0 0 12px;font-weight:600}.role{font-size:25px;color:${theme.secondary};font-weight:700;margin:0}
.details{position:absolute;left:78px;right:70px;bottom:60px;display:grid;grid-template-columns:1fr 1fr;gap:15px 55px;border-top:2px solid ${theme.primary};padding-top:26px;font-size:19px;line-height:1.3}.label{color:${theme.secondary};font-size:13px;text-transform:uppercase;letter-spacing:.08em;font-weight:700;display:block;margin-bottom:3px}
</style></head><body><div class="card"><div class="accent"></div><div class="brand">${logoMarkup(logo, card.company_name)}</div><div class="person"><h1 class="name">${escapeHtml(card.person_name)}</h1><p class="role">${escapeHtml(card.role)}</p></div><div class="details"><div><span class="label">Telefon</span>${escapeHtml(card.phone || "Bitte ergänzen")}</div><div><span class="label">E-Mail</span>${escapeHtml(card.email || "Bitte ergänzen")}</div><div><span class="label">Adresse</span>${escapeHtml(card.address || "Bitte ergänzen")}</div><div><span class="label">Website</span>${escapeHtml(card.website)}</div></div></div></body></html>`;
}

function businessCardBackHtml(card, theme, logo, qrData, tagline) {
  return `<!doctype html><html><head><meta charset="utf-8">${theme.fontLinks}<style>
*{box-sizing:border-box}html,body{margin:0;width:1050px;height:680px;overflow:hidden;font-family:${theme.bodyFont};background:${theme.primary};color:#fff}.card{width:1050px;height:680px;position:relative;padding:70px 78px;background:radial-gradient(circle at 80% 20%,${theme.secondary}99,transparent 36%),${theme.primary}}.logo{max-width:160px;max-height:120px;filter:${theme.logoOnDark}${theme.logoDarkPlate ? ";background:#fff;border-radius:14px;padding:12px 16px" : ""}}.logo-text{font-size:34px;font-weight:800}.message{position:absolute;left:78px;bottom:90px;width:610px;font-family:${theme.headingFont};font-size:48px;line-height:1.08;letter-spacing:-.02em}.qr{position:absolute;right:75px;bottom:75px;width:210px;height:210px;background:#fff;border-radius:18px;padding:14px}.qr img{width:100%;height:100%}.note{position:absolute;right:75px;bottom:42px;width:210px;text-align:center;font-size:14px;opacity:.82}.accent{position:absolute;right:0;top:0;width:22px;height:680px;background:${theme.accent}}
</style></head><body><div class="card"><div class="accent"></div>${logoMarkup(logo, card.company_name)}<div class="message">${escapeHtml(card.company_name)}<br><span style="color:${theme.accent}">${escapeHtml(tagline)}</span></div><div class="qr"><img src="${qrData}" alt="QR-Code"></div><div class="note">Website öffnen</div></div></body></html>`;
}

/**
 * Wartet auf den Textfit aus lib/art-direction.js.
 *
 * `fitAll()` läuft erst NACH document.fonts.ready und verkleinert dann iterativ.
 * Ohne diesen Haltepunkt entsteht das Bild währenddessen — und die Überläufe,
 * gegen die der Fit gebaut wurde, stehen im ausgelieferten PNG.
 *
 * Dokumente ohne Fit (Visitenkarten, Briefbogen) setzen das Flag nie; deshalb
 * wird nur gewartet, wenn das Skript überhaupt vorhanden ist.
 */
async function awaitTextFit(page) {
  const hatFit = await page.evaluate(() => typeof window.fitAll === "function").catch(() => false);
  if (!hatFit) return;
  await page.waitForFunction(() => window.__fitReady === true, null, { timeout: 5000 }).catch(() => {
    console.warn("  ⚠ Textfit nicht innerhalb von 5 s abgeschlossen — Motiv kann Überläufe zeigen.");
  });
}

async function screenshotHtml(page, html, file, width, height) {
  await page.setViewportSize({ width, height });
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await awaitTextFit(page);
  await page.screenshot({ path: file, type: "png" });
}

/**
 * Referenzbild für die KI-Bildgenerierung: liefert ein Raster-data-URI (PNG/JPEG
 * /WebP unverändert, SVG per Playwright zu PNG gerastert). Bildmodelle wie Gemini
 * lehnen SVG als Referenz ab ("Provided image is not valid"), daher der Umweg.
 * Gibt null zurück, wenn der Pfad nicht auflösbar ist oder das Rastern scheitert.
 */
async function rasterRefUri(page, outDir, relativePath, { size = 768, background = "#ffffff" } = {}) {
  if (!relativePath) return null;
  const uri = dataUri(outDir, relativePath);
  if (!uri) return null;
  if (path.extname(relativePath).toLowerCase() !== ".svg") return uri; // schon Raster
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;background:${background}}img{max-width:100%;max-height:100%;object-fit:contain}</style></head><body><img src="${uri}"></body></html>`;
  try {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(html, { waitUntil: "load" });
    const buffer = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: size, height: size } });
    return `data:image/png;base64,${buffer.toString("base64")}`;
  } catch {
    return null; // Rastern fehlgeschlagen → Referenz weglassen, nicht die ganze Generierung kippen.
  }
}

async function pdfFromHtml(page, html, file, format = "A4") {
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await awaitTextFit(page);
  await page.pdf({ path: file, format, printBackground: true });
}

// ── A4-Druckstücke (Flyer, Briefbogen, Rechnungsvorlage) ─────────────────

// A4 bei 96 dpi — für die Vorschau-PNGs derselben HTML-Dokumente.
const A4_PX = { width: 794, height: 1123 };

/** Fehlende Angabe als sichtbarer, gestylter Platzhalter statt Leerstelle. */
function fill(value) {
  return value ? escapeHtml(value) : '<em class="fill">Bitte ergänzen</em>';
}

/** Gemeinsames A4-Dokumentgerüst: mm-basiertes Layout, druckt randlos. */
function a4Doc(theme, css, body) {
  return `<!doctype html><html><head><meta charset="utf-8">${theme.fontLinks}<style>
@page{size:A4;margin:0}*{box-sizing:border-box}
html,body{margin:0;width:210mm;height:297mm;overflow:hidden;font-family:${theme.bodyFont};color:${theme.text};background:#fff}
.fill{color:#8a93a6;font-style:italic}
${css}</style></head><body>${body}</body></html>`;
}

/**
 * Briefkopf, Anschriftfeld und Fußzeile für Briefbogen und Rechnungsvorlage —
 * auf demselben DIN-5008-Raster wie mein eigenes Anschreiben (lib/din5008.js).
 * Der Kunde bekommt damit dieselbe Sorgfalt wie der Absender: Falzmarken,
 * Lochmarke, Fensterumschlag-Position, Infoblock.
 */
function stationeryDoc(st, theme, logo, { anschrift, infoblock = "", betreff = "", inhalt = "", extraCss = "" }) {
  // Manche Adressen beginnen bereits mit dem Firmennamen — dann nicht doppeln.
  const address = st.contact.address || "";
  const sender = address.trim().toLowerCase().startsWith(st.company_name.trim().toLowerCase())
    ? address
    : `${st.company_name}${address ? ` · ${address}` : ""}`;

  const briefTheme = {
    ink: theme.text,
    akzent: theme.accent,
    line: "#d8dce4",
    muted: "#8a93a6",
    bodyFont: theme.bodyFont,
    headingFont: theme.headingFont,
  };

  return a4Doc(theme, `${din5008Css(briefTheme)}
/* Feste Breite: SVG-Logos ohne intrinsische Größe kollabieren im absolut
   positionierten Briefkopf sonst auf 0 und fehlen komplett. */
.briefkopf .logo{width:42mm;max-height:20mm;object-fit:contain;object-position:right center;filter:${theme.logoOnLight}}
.logo-text{font-size:20px;font-weight:800;color:${theme.primary};text-align:right}
.brieffuss{border-top:.4mm solid ${theme.primary};padding-top:4mm;display:grid;grid-template-columns:1fr 1fr 1fr;gap:8mm;font-size:7.6pt;line-height:1.7;color:#4a5164}
.brieffuss strong{display:block;color:${theme.primary};font-size:8pt;margin-bottom:1mm}
.ib-label{font-family:${theme.headingFont};font-weight:700;color:${theme.primary};font-size:8.5pt;margin-bottom:2mm}
${extraCss}`,
    din5008Seite({
      akzentbalken: true,
      kopf: logoMarkup(logo, st.company_name),
      ruecksende: escapeHtml(sender),
      anschrift,
      infoblock,
      betreff,
      inhalt,
      fuss: `<div><strong>${escapeHtml(st.company_name)}</strong>${fill(st.contact.address)}</div>
<div><strong>Kontakt</strong>Telefon: ${fill(st.contact.phone)}<br>E-Mail: ${fill(st.contact.email)}<br>Web: ${escapeHtml(st.website)}</div>
<div><strong>Rechtsangaben</strong>USt-IdNr.: ${fill(st.legal.ust_id)}<br>Handelsregister: ${fill(st.legal.handelsregister)}<br>Registergericht: ${fill(st.legal.registergericht)}</div>`,
    }));
}

/**
 * Briefbogen. `muster: true` füllt das Blatt mit grauem Beispieltext — nur für
 * die Vorschau in Brief und Landingpage. Das ausgelieferte PDF bleibt leer,
 * sonst wäre die Vorlage unbrauchbar.
 */
function briefbogenHtml(st, theme, logo, { muster = false } = {}) {
  const musterCss = `
.muster-text p{font-size:10.5pt;line-height:1.6;margin-bottom:4mm;color:#b9bfcc}
.muster-text .betreff-zeile{font-weight:700;color:#9aa1b0;margin-bottom:6mm;font-size:11pt}
.muster-bar{height:2.6mm;background:#e7eaf0;border-radius:1mm;margin-bottom:2.2mm}
.muster-bar.kurz{width:62%}
.muster-hinweis{margin-top:14mm;font-size:7.5pt;color:#a9b0be;font-style:italic}`;

  const musterInhalt = `<div class="muster-text">
<div class="betreff-zeile">Betreff Ihres Schreibens</div>
<p>Sehr geehrte Damen und Herren,</p>
<div class="muster-bar"></div><div class="muster-bar"></div><div class="muster-bar kurz"></div>
<div style="height:6mm"></div>
<div class="muster-bar"></div><div class="muster-bar"></div><div class="muster-bar"></div><div class="muster-bar kurz"></div>
<div style="height:8mm"></div>
<p>Mit freundlichen Grüßen</p>
</div>
<div class="muster-hinweis">Beispielbelegung — das gelieferte PDF ist leer und direkt beschreibbar.</div>`;

  return stationeryDoc(st, theme, logo, {
    anschrift: muster
      ? ['<span class="fill">Musterfirma GmbH</span>', '<span class="fill">Musterstraße 1</span>', '<span class="fill">12345 Musterstadt</span>']
      : ['<em class="fill">Name und Anschrift des Empfängers</em>'],
    infoblock: `<dl>
<dt>Ansprechpartner</dt><dd><em class="fill">${muster ? "Max Mustermann" : "Bitte ergänzen"}</em></dd>
<dt>Telefon</dt><dd>${fill(st.contact.phone)}</dd>
<dt>E-Mail</dt><dd>${fill(st.contact.email)}</dd>
<dt>Datum</dt><dd><em class="fill">${muster ? "01.01.2026" : "Bitte ergänzen"}</em></dd>
</dl>`,
    inhalt: muster ? musterInhalt : "",
    extraCss: muster ? musterCss : "",
  });
}

function rechnungHtml(st, theme, logo) {
  // Musterbeträge, die rechnerisch aufgehen — als Vorlage erkennbar, nicht als echte Rechnung.
  const css = `
.meta .row{display:flex;justify-content:space-between;border-bottom:.2mm solid #e3e6ec;font-size:8.5pt;line-height:1.9}
.brieftext h1{font-family:${theme.headingFont};color:${theme.primary};font-size:17pt;margin:0 0 6mm}
table{width:100%;border-collapse:collapse;font-size:9.5pt}
th{text-align:left;color:${theme.primary};font-size:8pt;text-transform:uppercase;letter-spacing:.06em;border-bottom:.5mm solid ${theme.primary};padding:2mm 2mm}
td{padding:2.6mm 2mm;border-bottom:.2mm solid #e3e6ec}
.num{text-align:right}
.sums{margin-top:5mm;margin-left:auto;width:70mm;font-size:9.5pt}
.sums .row{display:flex;justify-content:space-between;padding:1.6mm 2mm}
.sums .total{border-top:.5mm solid ${theme.primary};font-weight:800;color:${theme.primary};font-size:11pt}
.note{margin-top:8mm;font-size:8.5pt;color:#8a93a6}`;

  return stationeryDoc(st, theme, logo, {
    extraCss: css,
    anschrift: ['<em class="fill">Name und Anschrift des Empfängers</em>'],
    infoblock: `<div class="ib-label">Rechnung</div><div class="meta">
<div class="row"><span>Rechnungsnr.</span><em class="fill">Bitte ergänzen</em></div>
<div class="row"><span>Rechnungsdatum</span><em class="fill">Bitte ergänzen</em></div>
<div class="row"><span>Leistungsdatum</span><em class="fill">Bitte ergänzen</em></div>
</div>`,
    inhalt: `<h1>Rechnung</h1>
<table><thead><tr><th>Pos.</th><th>Bezeichnung</th><th class="num">Menge</th><th class="num">Einzelpreis</th><th class="num">Gesamt</th></tr></thead>
<tbody>
<tr><td>1</td><td>Musterposition — Leistung oder Produkt</td><td class="num">1</td><td class="num">1.000,00 €</td><td class="num">1.000,00 €</td></tr>
<tr><td>2</td><td>Musterposition — weitere Leistung</td><td class="num">2</td><td class="num">250,00 €</td><td class="num">500,00 €</td></tr>
</tbody></table>
<div class="sums">
<div class="row"><span>Nettobetrag</span><span>1.500,00 €</span></div>
<div class="row"><span>zzgl. 19 % USt.</span><span>285,00 €</span></div>
<div class="row total"><span>Rechnungsbetrag</span><span>1.785,00 €</span></div>
</div>
<div class="note">Alle Positionen und Beträge sind Musterdaten. Pflichtangaben nach § 14 UStG vor Verwendung prüfen: Namen und Anschriften beider Parteien, Steuernummer oder USt-IdNr., Rechnungsnummer, Ausstellungs- und Leistungsdatum, Menge und Art der Leistung, Entgelt, Steuersatz und Steuerbetrag.</div>`,
  });
}

// ── HTML-Report ──────────────────────────────────────────────────────────

/** Wie die Bildherkunft im Report benannt wird. */
const BILDQUELLE_LABEL = {
  crawl: "Foto der Firma",
  ki: "KI-Motiv",
  keins: "typografisch",
};

function reportHtml(input, pkg, renderedFiles, theme, logo) {
  const cardsByPerson = renderedFiles.cards.map((entry) => `<article class="asset"><img src="${escapeHtml(entry.front)}" alt="Visitenkarte ${escapeHtml(entry.person)}"><strong>${escapeHtml(entry.person)}</strong><span>Vorderseite</span></article>`).join("");
  const socials = renderedFiles.social.map((entry) => `<article class="asset"><img src="${escapeHtml(entry.file)}" alt="${escapeHtml(entry.id)}"><strong>${escapeHtml(entry.platform)} · ${escapeHtml(entry.headline)}</strong><span>${escapeHtml(entry.layout)} · ${escapeHtml(BILDQUELLE_LABEL[entry.bildquelle] ?? "HTML")}</span></article>`).join("");
  // Nur Testläufe tragen ein Badge — echte Kundenausgaben bleiben unmarkiert.
  const modeBadge = pkg.meta.generator_mode === "offline" ? '<span class="badge">OFFLINE-TESTMODUS</span>' : "";

  // Neue Sektionen konditional: ältere Pakete ohne seo/flyer/stationery
  // rendern weiterhin ohne diese Blöcke. Fragmente aus lib/content-sections.js.
  const seoSection = pkg.seo ? `<section class="container"><h2>SEO &amp; KI-Sichtbarkeit (GEO)</h2><p class="lead">${escapeHtml(pkg.seo.summary)}</p><div class="table-wrap"><table><thead><tr><th>Check</th><th>Status</th><th>Befund</th></tr></thead><tbody>${seoRows(pkg)}</tbody></table></div><h3>Empfehlungen</h3><div class="grid">${seoRecs(pkg)}</div></section>` : "";

  const flyerCards = asArray(renderedFiles.flyer)
    .map(
      (f) =>
        `<article class="asset"><img src="${escapeHtml(f.preview)}" alt="Flyer ${escapeHtml(f.titel)} — ${escapeHtml(input.company.short_name)}"><strong>${escapeHtml(f.titel)}</strong><span>A5 · druckfähig</span><a class="dl" href="${escapeHtml(f.pdf)}" download>PDF herunterladen</a></article>`
    )
    .join("");
  const flyerSection = flyerCards
    ? `<section class="container"><h2>Flyer</h2><div class="asset-grid">${flyerCards}</div></section>`
    : "";

  const printSection = renderedFiles.print ? `<section class="container"><h2>Briefbogen &amp; Rechnungsvorlage</h2><div class="asset-grid"><article class="asset"><img src="${escapeHtml(renderedFiles.print.briefbogen.preview)}" alt="Briefbogen"><strong>Briefbogen</strong><span>A4 · druckfähig</span><a class="dl" href="${escapeHtml(renderedFiles.print.briefbogen.pdf)}" download>PDF herunterladen</a></article><article class="asset"><img src="${escapeHtml(renderedFiles.print.rechnung.preview)}" alt="Rechnungsvorlage"><strong>Rechnungsvorlage</strong><span>A4 · Muster mit Platzhaltern</span><a class="dl" href="${escapeHtml(renderedFiles.print.rechnung.pdf)}" download>PDF herunterladen</a></article></div></section>` : "";

  const deckSection = renderedFiles.deck ? `<section class="container"><h2>Pitch-Deck</h2><div class="notice"><strong>Marketingkonzept ${escapeHtml(input.company.short_name)}</strong><p>${renderedFiles.deck.slides} Folien im Immersive-Markets-Layout — als interaktive Präsentation und als PDF.</p><a class="dl" href="${escapeHtml(renderedFiles.deck.html)}">Deck öffnen</a> <a class="dl" href="${escapeHtml(renderedFiles.deck.pdf)}" download>PDF herunterladen</a></div></section>` : "";

  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Marketing Starter Kit – ${escapeHtml(input.company.short_name)}</title>${theme.fontLinks}<style>
:root{--primary:${theme.primary};--secondary:${theme.secondary};--accent:${theme.accent};--bg:${theme.background};--text:${theme.text}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:${theme.bodyFont};line-height:1.5}h1,h2,h3{font-family:${theme.headingFont}}.hero{background:var(--primary);color:#fff;padding:72px max(24px,calc((100vw - 1180px)/2));display:grid;grid-template-columns:1fr auto;gap:50px;align-items:center}.hero img{max-width:130px;max-height:90px;filter:${theme.logoOnDark}${theme.logoDarkPlate ? ";background:#fff;border-radius:12px;padding:10px 14px" : ""}}.hero h1{font-size:54px;line-height:1.05;margin:20px 0}.hero p{font-size:22px;max-width:760px}.badge{display:inline-block;background:var(--accent);color:var(--primary);padding:9px 14px;border-radius:999px;font-weight:800}.container{max-width:1180px;margin:auto;padding:55px 24px}h2{font-size:36px;margin:0 0 24px}h3{font-size:25px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:22px}.metric,.pillar,.notice{background:#fff;border-radius:22px;padding:25px;box-shadow:0 10px 35px #00145012}.metric span{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:var(--secondary)}.metric strong{display:block;font-size:29px;text-transform:capitalize;margin:5px 0}.pillar strong{font-size:21px}.asset-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:22px}.asset{background:#fff;border-radius:22px;padding:14px;box-shadow:0 10px 35px #00145012}.asset img{display:block;width:100%;border-radius:15px;margin-bottom:12px}.asset strong,.asset span{display:block}.asset span{font-size:13px;color:#667296;margin-top:4px}.table-wrap{overflow:auto;background:#fff;border-radius:22px;padding:18px;box-shadow:0 10px 35px #00145012}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:13px;border-bottom:1px solid #e5e7ee;vertical-align:top}th{color:var(--secondary);font-size:13px;text-transform:uppercase;letter-spacing:.06em}.notice{border-left:8px solid var(--accent)}footer{background:var(--primary);color:#fff;padding:35px;text-align:center}.lead{font-size:19px;max-width:900px;margin:0 0 24px}.pill{display:inline-block;padding:4px 12px;border-radius:999px;font-size:13px;font-weight:700;white-space:nowrap}.pill-ok{background:#e3f6ec;color:#12804a}.pill-teilweise{background:#fdf0dd;color:#a8560a}.pill-fehlt{background:#fde4e4;color:#b02020}.pill-prio-hoch{background:#fde4e4;color:#b02020}.pill-prio-mittel{background:#fdf0dd;color:#a8560a}.pill-prio-niedrig{background:#e8ecf5;color:#42506e}.rec-head{display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap}.tag{font-size:12px;text-transform:uppercase;letter-spacing:.07em;font-weight:700;color:var(--secondary)}h3{margin:34px 0 18px}.dl{display:inline-block;margin-top:10px;padding:9px 16px;background:var(--primary);color:#fff;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px}@media(max-width:850px){.grid,.asset-grid{grid-template-columns:1fr}.hero{grid-template-columns:1fr}.hero h1{font-size:40px}}
</style></head><body><header class="hero"><div>${modeBadge}<h1>Marketing Starter Kit<br>${escapeHtml(input.company.short_name)}</h1><p>${escapeHtml(pkg.strategy.executive_summary)}</p></div>${logo ? `<img src="${logo}" alt="${escapeHtml(input.company.name)}">` : ""}</header><main><section class="container"><h2>Empfohlene Kanalstrategie</h2><div class="grid">${channelCards(pkg)}</div></section><section class="container"><h2>Content-Schwerpunkte</h2><div class="grid">${pillarCards(pkg)}</div></section><section class="container"><h2>4-Wochen-Contentplan</h2><div class="table-wrap"><table><thead><tr><th>Datum</th><th>Kanal</th><th>Thema</th><th>Format</th><th>CTA</th></tr></thead><tbody>${planRows(pkg)}</tbody></table></div></section>${seoSection}<section class="container"><h2>Social-Media-Motive</h2><div class="asset-grid">${socials}</div></section><section class="container"><h2>Visitenkarten-Entwürfe</h2><div class="asset-grid">${cardsByPerson || '<div class="notice">Keine Person im Impressum sicher erkannt.</div>'}</div></section>${flyerSection}${printSection}${deckSection}</main><footer>Marketing Starter Kit · ${escapeHtml(input.company.name)}</footer></body></html>`;
}

// ── Orchestrierung ───────────────────────────────────────────────────────

export async function renderPackage(outDir, { aiImages = hasOpenRouterKey(), offline = false } = {}) {
  const profile = readJson(path.join(outDir, "ci-profile.json"));
  const input = readJson(path.join(outDir, "strategy", "marketing-input.json"));
  const pkg = readJson(path.join(outDir, "marketing-package.json"));
  // Ein Zeitfenster je Lauf — Landingpage und Brief müssen dasselbe Datum nennen.
  writeLeadWindow(outDir);
  const theme = themeFromProfile(profile);
  // Farbrollen einmal je Firma: Markenfläche + genau eine Signalfarbe. Alle
  // Creatives zeichnen daraus, damit Motive und Flyer dieselbe Handschrift haben.
  const ad = artDirection(theme);

  // Hell/Dunkel-Fassung kommt aus derive.js (lib/logo.js). Liegt eine echte
  // Gegenfassung vor, wird sie benutzt statt gefiltert — ein CSS-Filter macht
  // aus einem mehrfarbigen Logo immer nur eine Silhouette. `asset_selection`
  // aus älteren Läufen kennt die Felder nicht: dann greift der alte Weg.
  const sel = input.asset_selection;
  const altLauf = sel.logo_hell === undefined;
  // Bei einem Altlauf werden Helligkeitslage und eigene Fläche hier nachgemessen
  // — das braucht eine Page (lib/logo-tone.js) und passiert deshalb erst nach
  // dem Browser-Start weiter unten. Bis dahin gelten neutrale Werte.
  theme.logoOnLight = altLauf ? "none" : sel.logo_hell_filter;
  theme.logoOnDark = altLauf ? "none" : sel.logo_dunkel_filter;
  theme.logoDarkPlate = altLauf ? false : Boolean(sel.logo_dunkel_platte);
  const logoHell = dataUri(outDir, altLauf ? sel.logo : sel.logo_hell);
  const logoDunkel = dataUri(outDir, altLauf ? sel.logo : sel.logo_dunkel);
  const renderedDir = ensureDir(path.join(outDir, "rendered"));
  const socialDir = emptyDir(path.join(renderedDir, "social"));
  const cardDir = emptyDir(path.join(renderedDir, "business-cards"));

  // Das Creative zeichnet IMMER der HTML-Renderer. Das Bildmodell liefert nur
  // noch Fotos für Foto-Archetypen, denen der Crawl-Pool keines hergab.
  // Der Motiv-Block wird EINMAL gebaut und über alle Bilder wiederverwendet.
  const brandBlock = aiImages ? buildBrandBlock(profile) : null;
  console.log("  ▶ Social-Motive per HTML-Renderer (Typografie, Marke, Farbe)");
  if (aiImages) console.log(`    Fotolücken per KI-Motiv (${DEFAULT_IMAGE_MODEL})`);

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    throw new Error(
      `Playwright Chromium konnte nicht gestartet werden. Bitte einmal 'npx playwright install chromium' ausführen. Ursache: ${error.message}`
    );
  }
  const page = await browser.newPage();
  const renderedFiles = { social: [], cards: [] };

  try {
    // Altlauf: `asset_selection` kennt die Fassungsfelder nicht. Beides wird
    // pixelbasiert gemessen statt geraten — aus dem SVG-Quelltext kam der
    // schwarze Klotz auf jedem Druckstück, aus dem Dateiformat der weiße Klotz
    // auf jeder dunklen Fläche. Dieselbe Regel wie in lib/logo.js: eigene
    // Fläche → unverändert auf weißer Platte, sonst Aufhell-Filter.
    if (altLauf) {
      const ton = await analyseLogoTon(page, logoHell);
      theme.logoOnLight = ton.dunkeln ? "brightness(0)" : "none";
      theme.logoOnDark = ton.eigeneFlaeche ? "none" : "brightness(0) invert(1)";
      theme.logoDarkPlate = ton.eigeneFlaeche;
    }

    // Ein echtes Kundenfoto als Anmutungsreferenz für generierte Motive — damit
    // die Bildwelt zusammenbleibt. Raster (SVG → PNG), sonst lehnt das Modell ab.
    const stilRef = aiImages
      ? await (async () => {
          const erstes = pkg.social_posts.map((p) => p.visual.asset_path).find(Boolean);
          return erstes ? rasterRefUri(page, outDir, erstes) : null;
        })()
      : null;

    for (const post of pkg.social_posts) {
      const fileName = `${post.id}.png`;
      const outFile = path.join(socialDir, fileName);
      const brauchtBild = Boolean(layoutMeta(post.visual.layout)?.needsImage);
      let hero = dataUri(outDir, post.visual.asset_path);
      let bildquelle = hero ? "crawl" : "keins";

      // Fotolücke schließen: Foto-Archetyp, für den der Pool nichts hergab.
      // Das Modell liefert NUR das Foto — Text, Logo und Farbe kommen aus HTML.
      if (brauchtBild && !hero && aiImages) {
        try {
          const prompt = buildPostPrompt(brandBlock, post, { hasReference: Boolean(stilRef) });
          const { buffer, mediaType } = await generateImage({
            prompt,
            referenceImages: [stilRef].filter(Boolean),
          });
          hero = `data:${mediaType};base64,${buffer.toString("base64")}`;
          bildquelle = "ki";
        } catch (error) {
          console.warn(`  ⚠ KI-Motiv für ${post.id} fehlgeschlagen (${error.message}).`);
        }
      }

      // Immer noch kein Foto für einen Foto-Archetyp? Dann wäre die Bildfläche
      // ein grauer Kasten. Statt hart abzubrechen wechselt GENAU dieser Post auf
      // den typografischen Gegenpart — sichtbar im Log und im Report, nicht still.
      let motiv = post;
      if (brauchtBild && !hero) {
        const ersatz = TYPO_ERSATZ[post.visual.layout] ?? "type-hero";
        console.warn(`  ⚠ ${post.id}: kein Foto verfügbar — Archetyp "${post.visual.layout}" → "${ersatz}".`);
        motiv = { ...post, visual: { ...post.visual, layout: ersatz } };
        (renderedFiles.socialWarnings ??= []).push(
          `${post.id}: ohne Foto gerendert (Archetyp auf "${ersatz}" gewechselt).`
        );
      }

      await screenshotHtml(
        page,
        socialHtml(motiv, input.company.short_name, theme, ad, { hell: logoHell, dunkel: logoDunkel }, hero, profile.firma?.claim_slogan),
        outFile, 1080, 1080
      );

      renderedFiles.social.push({
        id: post.id,
        date: post.date,
        platform: post.platform,
        headline: post.headline,
        template: post.visual.template,
        layout: motiv.visual.layout,
        colorway: post.visual.colorway,
        // Bezeichnet seit dem Rollentausch die HERKUNFT DES FOTOS, nicht den
        // Renderer — gezeichnet wird jedes Motiv per HTML.
        bildquelle,
        file: `social/${fileName}`,
      });
    }
    const proQuelle = (q) => renderedFiles.social.filter((s) => s.bildquelle === q).length;
    console.log(
      `  ✓ Social-Motive: ${proQuelle("crawl")} mit Foto aus dem Crawl` +
      (proQuelle("ki") ? `, ${proQuelle("ki")} mit KI-Motiv` : "") +
      `, ${proQuelle("keins")} typografisch`
    );

    // Tagline aus Call C; alte Pakete fallen auf Claim bzw. den früheren Fixtext zurück.
    const cardTagline = pkg.flyer?.card_tagline || profile.firma?.claim_slogan || "Kompetenz sichtbar machen.";
    for (const card of pkg.business_cards) {
      const base = slugify(card.person_name);
      const qrData = await QRCode.toDataURL(card.qr_target, { margin: 1, width: 420, errorCorrectionLevel: "M" });
      await screenshotHtml(page, businessCardFrontHtml(card, theme, logoHell), path.join(cardDir, `${base}-front.png`), 1050, 680);
      await screenshotHtml(page, businessCardBackHtml(card, theme, logoDunkel, qrData, cardTagline), path.join(cardDir, `${base}-back.png`), 1050, 680);
      renderedFiles.cards.push({ person: card.person_name, front: `business-cards/${base}-front.png`, back: `business-cards/${base}-back.png` });
    }

    // Konditional: ältere marketing-package.json (vor seo/flyer/stationery)
    // bleiben render-fähig, ohne dass leere Ordner entstehen.
    if (pkg.flyer) {
      const flyerDir = emptyDir(path.join(renderedDir, "flyer"));
      const qrData = await QRCode.toDataURL(pkg.flyer.qr_target, { margin: 1, width: 420, errorCorrectionLevel: "M" });
      // Motiv für den Bogen: das erste Bild, das ein Post schon inhaltlich
      // ausgewählt hat — sonst das erste nutzbare aus dem Profil. Kein neues
      // Auswahlverfahren, damit Flyer und Motive dieselbe Bildwelt zeigen.
      const flyerHero =
        pkg.social_posts.map((p) => dataUri(outDir, p.visual.asset_path)).find(Boolean) ??
        asArray(profile.assets?.bilder)
          .map((b) => dataUri(outDir, typeof b === "string" ? b : b?.pfad))
          .find(Boolean) ??
        null;

      const flyerCtx = {
        flyer: pkg.flyer,
        contact: pkg.flyer.contact,
        cta: pkg.flyer.cta,
        qr: qrData,
        hero: flyerHero,
        produkte: asArray(profile.produkte).filter((p) => p?.name),
        company: input.company.short_name,
        claim: profile.firma?.claim_slogan,
        theme,
        // Beide Fassungen: das Kopfband des Leistungsbogens und der Scrim des
        // Unternehmensprofils liegen dunkel, auch wenn der Bogen Papier ist.
        logos: { hell: logoHell, dunkel: logoDunkel },
      };

      renderedFiles.flyer = [];
      for (const variante of passendeVarianten(flyerCtx)) {
        const palette = { ...ad, ...resolveColorway(variante.colorway, ad) };
        const aufDunkel = palette.ink === "#ffffff";
        const platte = aufDunkel && theme.logoDarkPlate;
        const aufHellemGrund = !aufDunkel || platte;
        const html = variante.render({
          ...flyerCtx,
          ...palette,
          logo: (aufHellemGrund ? logoHell : logoDunkel) ?? logoHell ?? logoDunkel,
          logoFilter: aufHellemGrund ? theme.logoOnLight : theme.logoOnDark,
          logoPlatte: platte,
        });
        await pdfFromHtml(page, html, path.join(flyerDir, `flyer-${variante.id}-a5.pdf`), "A5");
        await screenshotHtml(page, html, path.join(flyerDir, `flyer-${variante.id}.png`), A5_PX.width, A5_PX.height);
        renderedFiles.flyer.push({
          id: variante.id,
          titel: variante.titel,
          pdf: `flyer/flyer-${variante.id}-a5.pdf`,
          preview: `flyer/flyer-${variante.id}.png`,
        });
      }
      console.log(`  ✓ Flyer: ${renderedFiles.flyer.map((f) => f.titel).join(", ")} (A5)`);
    }

    if (pkg.stationery) {
      const printDir = emptyDir(path.join(renderedDir, "print"));
      // Das PDF bleibt leer (sonst ist die Vorlage unbrauchbar); die Vorschau
      // zeigt einen grau angedeuteten Musterbrief — ein weißes Blatt verkauft
      // das Stück auf Brief und Landingpage sonst unter Wert.
      const briefHtml = briefbogenHtml(pkg.stationery, theme, logoHell);
      await pdfFromHtml(page, briefHtml, path.join(printDir, "briefbogen-a4.pdf"));
      const briefMusterHtml = briefbogenHtml(pkg.stationery, theme, logoHell, { muster: true });
      await screenshotHtml(page, briefMusterHtml, path.join(printDir, "briefbogen-preview.png"), A4_PX.width, A4_PX.height);
      const invoiceHtml = rechnungHtml(pkg.stationery, theme, logoHell);
      await pdfFromHtml(page, invoiceHtml, path.join(printDir, "rechnung-vorlage-a4.pdf"));
      await screenshotHtml(page, invoiceHtml, path.join(printDir, "rechnung-preview.png"), A4_PX.width, A4_PX.height);
      renderedFiles.print = {
        briefbogen: { pdf: "print/briefbogen-a4.pdf", preview: "print/briefbogen-preview.png" },
        rechnung: { pdf: "print/rechnung-vorlage-a4.pdf", preview: "print/rechnung-preview.png" },
      };
    }

    // Pitch-Deck (IM-Absender-Branding). Guard: ältere Pakete ohne pitch
    // rendern weiterhin ohne Deck.
    if (pkg.pitch) {
      const imBrand = readJson(path.join(here, "im-brand.json"), IM_BRAND_DEFAULTS);
      const missingIm = ["phone", "address", "linkedin"].filter((key) => !imBrand.person?.[key]);
      if (missingIm.length) {
        console.log(`  ℹ im-brand.json: ${missingIm.join(", ")} noch nicht ausgefüllt – Kontaktfolie zeigt Platzhalter.`);
      }
      const auditMeta = readJson(path.join(outDir, "strategy", "seo-audit.json"), null)?.meta ?? null;
      renderedFiles.deck = await renderDeck(outDir, page, { pkg, profile, input, theme, imBrand, logo: logoDunkel, auditMeta });
    }
  } finally {
    await page.close();
    await browser.close();
  }

  const reportFile = path.join(renderedDir, "marketing-starter-kit.html");
  writeText(reportFile, reportHtml(input, pkg, renderedFiles, theme, logoDunkel));
  writeText(path.join(renderedDir, "render-manifest.json"), `${JSON.stringify(renderedFiles, null, 2)}\n`);

  // Landingpage als letzter Schritt — reines Packaging der Render-Ausgaben.
  if (pkg.flyer) {
    const imBrand = readJson(path.join(here, "im-brand.json"), IM_BRAND_DEFAULTS);
    renderedFiles.landing = await writeLanding(outDir, { pkg, input, imBrand, logoFile: (altLauf ? sel.logo : sel.logo_dunkel), logoPlatte: theme.logoDarkPlate, logoFilter: theme.logoOnDark }, renderedFiles);
    console.log(`  ➜ Landing-Ordner: ${path.join(outDir, "landing")} (upload-fertig; Deck-Embed braucht gehostetes Netz)`);
  }

  console.log(`✔ Rendering abgeschlossen: ${reportFile}`);
  const extras = [
    asArray(renderedFiles.flyer).length ? `${asArray(renderedFiles.flyer).length} A5-Flyer (PDF + Vorschau)` : null,
    renderedFiles.print ? "Briefbogen + Rechnungsvorlage (PDF + Vorschau)" : null,
    renderedFiles.deck ? `Pitch-Deck (${renderedFiles.deck.slides} Folien, HTML + PDF)` : null,
  ].filter(Boolean);
  console.log(
    `  ${renderedFiles.social.length} Social-Motive, ${renderedFiles.cards.length * 2} Visitenkarten-Seiten` +
    (extras.length ? `, ${extras.join(", ")}` : "")
  );

  // Akquise-Brief als letzter Schritt: er zeigt die gerenderten Erzeugnisse und
  // verweist auf die Landingpage. Seine Warnungen sollen die letzte Ausgabe des
  // Laufs sein. Im Offline-Modus bewusst NICHT — ein gedruckter Brief mit
  // Platzhaltertext wäre nach dem Versand nicht mehr einzufangen.
  if (offline) {
    console.log("  ℹ Offline-Modus: Akquise-Brief übersprungen (kein Platzhaltertext auf Papier).");
  } else {
    renderedFiles.brief = await writeBrief(outDir);
    writeText(path.join(renderedDir, "render-manifest.json"), `${JSON.stringify(renderedFiles, null, 2)}\n`);
  }

  return reportFile;
}

// CLI-Einstieg
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2];
  if (!outDir) {
    console.error("Nutzung: node render.js output/<firmen-slug> [--no-ai-images]");
    process.exit(1);
  }
  // --no-ai-images erzwingt den HTML-Renderer (Tests/kein API-Verbrauch).
  const options = process.argv.includes("--no-ai-images") ? { aiImages: false } : {};
  renderPackage(outDir, options).catch((error) => {
    console.error("Rendering fehlgeschlagen:", error.message);
    process.exit(1);
  });
}
