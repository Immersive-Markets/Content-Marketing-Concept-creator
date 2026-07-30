/**
 * social-layouts.js — die sieben Motiv-Archetypen als HTML (1080x1080).
 *
 * Bewusst neben render.js, das mit Visitenkarten und Report schon genug trägt.
 * Welcher Archetyp ein Post bekommt, entscheidet lib/layout.js; welche Farben
 * dahinter liegen, löst lib/art-direction.js pro Colorway auf. Hier wird nur
 * gezeichnet.
 *
 * Unterschieden wird zuerst über die Silhouette (Textlage, Bildbehandlung,
 * Logoposition) — nicht über Farbe. Auf Thumbnail-Größe registriert nur die
 * Silhouette, deshalb ist der Colorway nur der zweite Unterscheider.
 *
 * Alle Maße in `cqw` statt `px`: dieselbe Zeichnung trägt damit im 1080er-Quadrat
 * und in der Deck-Vorschau identische Proportionen, und die Skala steht an einer
 * Stelle (lib/art-direction.js) statt in sieben.
 *
 * Die Fläche wird GEFÜLLT, nicht dekoriert: jedes Layout verteilt seinen Inhalt
 * über eine Safe-Area-Spalte in drei Bänder (Marke oben, Aussage in der Mitte,
 * Handlung unten). Die frühere Fassung setzte den Text mittig und ließ oben und
 * unten je ein Drittel leer — das war der Hauptgrund, warum die Motive dünn wirkten.
 *
 * Jeder Renderer bekommt einen ctx:
 *   { post, company, claim, theme, logo, hero,
 *     surface, ink, signal, signalInk, signalFlaechig, line,
 *     logoFilter, logoPlatte, paper, steel, flaeche }
 * `logo` ist bereits die zur Flächenlage passende Fassung (render.js wählt sie
 * aus asset_selection.logo_hell/logo_dunkel).
 *
 * Kein interner Tag (früher pillar_id als Eyebrow): die freigewordene Fläche
 * trägt jetzt echten Inhalt — Sub-Headline, Claim und einen CTA-Chip.
 */

import { LAYOUTS } from "./lib/layout.js";
import { escapeHtml } from "./lib/text.js";
import { baseCss, FIT_SCRIPT, SCALE, logoAuf } from "./lib/art-direction.js";

function shell(ctx, css, body) {
  const { theme } = ctx;
  return `<!doctype html>
<html><head><meta charset="utf-8">${theme.fontLinks}<style>
*{box-sizing:border-box}html,body{margin:0;width:1080px;height:1080px;overflow:hidden;font-family:${theme.bodyFont}}
.canvas{width:1080px;height:1080px;background:${ctx.surface};color:${ctx.ink}}
${baseCss(ctx, theme)}
${css}
</style></head><body><div class="canvas">${body}</div>${FIT_SCRIPT}</body></html>`;
}

/**
 * Logo als Bild, sonst der Firmenname als Wortmarke.
 *
 * Die weiße Platte ist die AUSNAHME, nicht die Regel: sie kommt nur noch, wenn
 * lib/logo.js weder eine echte helle Gegenfassung gefunden hat noch ein SVG
 * vorliegt, dessen Silhouette sich gefahrlos aufhellen ließe — also genau bei
 * Rastergrafiken mit deckendem Hintergrund (das „leere Kästchen"-Artefakt).
 * In allen anderen Fällen liegt das Logo frei auf der Fläche.
 */
function logoMark(ctx, { w = 14, h = 7.8, align = "left center" } = {}) {
  const { logo, company, ink, logoFilter = "none", logoPlatte = false } = ctx;
  if (logo) {
    const img = `<img src="${logo}" alt="${escapeHtml(company)}" style="width:${w}cqw;height:${h}cqw;object-fit:contain;object-position:${align};display:block;filter:${logoFilter}">`;
    if (logoPlatte) {
      return `<span style="display:inline-flex;background:#fff;border-radius:1.3cqw;padding:1.5cqw 1.9cqw">${img}</span>`;
    }
    return img;
  }
  return `<div style="color:${ink};font-weight:900;font-size:2.4cqw;letter-spacing:-.01em;white-space:nowrap">${escapeHtml(company)}</div>`;
}

/** "EPS Electronic Products" → "EP" (nur für logo-monogram ohne Logo). */
function initials(company) {
  const words = String(company ?? "").trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "•";
}

/** Letztes Wort der Headline in Signalfarbe — jedes Wort einzeln escapen. */
function headlineSignalLastWord(text, signal) {
  const words = String(text ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const last = words.pop();
  const head = words.map(escapeHtml).join(" ");
  return `${head}${head ? " " : ""}<span style="color:${signal}">${escapeHtml(last)}</span>`;
}

const headline = (post) => escapeHtml(post.visual.headline);
const subline = (post) => escapeHtml(post.visual.subline);

/**
 * Ab hier ist ein Claim kein Kicker mehr, sondern ein Absatz.
 *
 * Die Rolle oben rechts trägt „Seit 1987" oder „Industriepartner seit 1987".
 * Ein Satz wie „Mehr als 50 Jahre Erfahrung in der Verarbeitung technischer
 * Kunststoffe" bricht dort auf drei Zeilen und steht auf allen zwölf Motiven
 * gleich — dann lieber weglassen. Gekürzt wird NICHT: ein Claim ist ein
 * Markenbestandteil, an dem wir nichts zurechtschneiden.
 */
const CLAIM_MAX = 48;

/**
 * Markenzeile: Logo links, Claim rechts. Der Claim ist belegter Profilinhalt
 * (firma.claim_slogan) — fehlt er, bleibt die Zeile einspaltig, statt dass hier
 * etwas erfunden wird.
 */
function brandRow(ctx, opts = {}) {
  const roh = String(ctx.claim ?? "").trim();
  const claim = roh.length <= CLAIM_MAX ? roh : "";
  // display:block ist hier kein Kosmetikflag: auf einem Inline-Element wird
  // max-width ignoriert, und der Claim lief quer über das Foto bis aus der
  // Safe Area heraus.
  const rechts = claim
    ? `<span class="kicker fit" data-fit data-min="11" style="display:block;color:${ctx.ink};opacity:.82;max-width:38cqw;max-height:4.4cqw;text-align:right">${escapeHtml(claim)}</span>`
    : "";
  return `<div class="brand-row">${logoMark(ctx, opts)}${rechts}</div>`;
}

/**
 * CTA-Chip: echter Inhalt statt internem Tag. Gefüllte Pille im Signal mit
 * kontrastsicherer Textfarbe. Fehlt der CTA, nichts.
 */
function ctaChip(ctx) {
  const cta = ctx.post.cta;
  if (!cta) return "";
  return `<span class="pill fit" data-fit data-min="13" style="max-height:5.4cqw">${escapeHtml(cta)}<span style="font-weight:900">→</span></span>`;
}

/** Outline-CTA für Layouts, in denen ein gefüllter Chip zu laut wäre. */
function ctaOutline(ctx) {
  const cta = ctx.post.cta;
  if (!cta) return "";
  return `<span class="pill fit" data-fit data-min="13" style="background:transparent;color:${ctx.ink};border:.28cqw solid ${ctx.ink};max-height:5.4cqw">${escapeHtml(cta)}<span style="opacity:.65">→</span></span>`;
}

/**
 * Die Drei-Band-Spalte, die alle Layouts teilen.
 *
 * `.main` hängt am unteren Rand (`margin-top:auto`), nicht in der Mitte. Mit nur
 * Headline und Subline schwebt ein mittig zentrierter Block sonst im Nichts und
 * lässt oben wie unten ein leeres Drittel — genau der Eindruck, der die alten
 * Motive dünn wirken ließ. Unten verankert liest sich derselbe Text als
 * gesetzter Anschnitt und die Leerfläche oben als Absicht.
 */
const BANDS = `
.brand-row{width:100%;display:flex;align-items:center;justify-content:space-between;gap:3cqw}
.main{margin-top:auto;display:grid;gap:${SCALE.gap}cqw}
.foot{margin-top:3cqw;display:flex;align-items:flex-end;justify-content:space-between;gap:3cqw}`;

// ── 1. photo-full ────────────────────────────────────────────────────────
// Foto in voller Sättigung, Scrim NUR hinter dem Text. Signalkante links.
function photoFull(ctx) {
  const { post, hero, signal } = ctx;
  return shell(
    ctx,
    `${BANDS}
.hero{position:absolute;inset:0;--photo:url("${hero}");--overlay:linear-gradient(180deg,rgba(7,12,16,.42) 0%,rgba(7,12,16,.16) 34%,rgba(7,12,16,.86) 78%,rgba(7,12,16,.94) 100%)}
.safe{color:#fff}
.headline{font-size:${SCALE.headlineXl}cqw;max-height:31cqw}
.copy{font-size:2.35cqw;max-width:64cqw;max-height:8cqw;color:#e8edf1}
.foot{align-items:center}`,
    `<div class="photo hero"></div><div class="edge"></div>
<div class="safe">${brandRow(logoAuf(ctx, "dunkel"))}
<div class="main"><div class="bar"></div><h1 class="headline fit" data-fit data-min="30">${headline(post)}</h1><p class="copy fit" data-fit data-min="15">${subline(post)}</p></div>
<div class="foot">${ctaChip({ ...ctx, signal })}</div></div>`
  );
}

// ── 2. photo-split ───────────────────────────────────────────────────────
// Harter 52/48-Schnitt, kein Overlay aufs Foto, Signalnaht. Logo unten rechts.
function photoSplit(ctx) {
  const { post, hero, surface, ink, signal } = ctx;
  return shell(
    ctx,
    `${BANDS}
.photo-band{position:absolute;top:0;left:0;right:0;height:52cqw;--photo:url("${hero}");--overlay:linear-gradient(180deg,rgba(7,12,16,.62) 0%,rgba(7,12,16,.22) 26%,transparent 52%)}
.seam{position:absolute;top:52cqw;left:0;right:0;height:1cqw;background:${signal};z-index:5}
.panel{position:absolute;top:53cqw;left:0;right:0;bottom:0;background:${surface};color:${ink}}
.safe{inset:auto ${SCALE.safe}cqw ${SCALE.safe}cqw;top:${53 + SCALE.safe}cqw;display:flex;flex-direction:column}
.top-brand{position:absolute;top:${SCALE.safe}cqw;left:${SCALE.safe}cqw;right:${SCALE.safe}cqw;z-index:6;display:flex;align-items:center;justify-content:space-between;gap:3cqw}
.headline{font-size:6.6cqw;max-height:21cqw}
.copy{max-width:74cqw;max-height:9cqw;opacity:.9}
.main{display:grid;gap:${SCALE.gap}cqw;margin-top:auto}
.foot{align-items:center}`,
    `<div class="photo photo-band"></div><div class="seam"></div><div class="panel"></div>
<div class="top-brand">${brandRow(logoAuf(ctx, "dunkel"), { w: 13, h: 6.4 })}</div>
<div class="safe"><div class="main"><div class="bar"></div><h1 class="headline fit" data-fit data-min="26">${headline(post)}</h1><p class="copy fit" data-fit data-min="15">${subline(post)}</p></div>
<div class="foot">${ctaChip(ctx)}</div></div>`
  );
}

// ── 3. photo-frame ───────────────────────────────────────────────────────
// Anzeigen-Anmutung: gerundete Foto-Karte in Duotone, Headline darunter.
function photoFrame(ctx) {
  const { post, hero, surface, signal } = ctx;
  return shell(
    ctx,
    `${BANDS}
.frame{position:absolute;top:16cqw;left:${SCALE.safe}cqw;right:${SCALE.safe}cqw;height:44cqw;border-radius:${SCALE.radius}cqw;overflow:hidden}
.frame .img{position:absolute;inset:0;background:url("${hero}") center/cover no-repeat;filter:grayscale(1) contrast(1.06)}
.frame .tint{position:absolute;inset:0;background:${signal};mix-blend-mode:multiply;opacity:.8}
.frame .lift{position:absolute;inset:0;background:${surface};mix-blend-mode:screen;opacity:.16}
.safe{display:flex;flex-direction:column}
.main{margin-top:48cqw;margin-bottom:0}
.headline{font-size:6.2cqw;max-height:20cqw}
.copy{max-width:72cqw;max-height:9cqw;opacity:.86}
.foot{margin-top:auto}`,
    `<div class="frame"><div class="img"></div><div class="tint"></div><div class="lift"></div></div>
<div class="safe">${brandRow(ctx, { w: 13, h: 6.4 })}
<div class="main"><div class="bar"></div><h1 class="headline fit" data-fit data-min="26">${headline(post)}</h1><p class="copy fit" data-fit data-min="15">${subline(post)}</p></div>
<div class="foot">${ctaChip(ctx)}</div></div>`
  );
}

// ── 4. type-hero ─────────────────────────────────────────────────────────
// Reine Typografie, Headline riesig, letztes Wort im Signal.
function typeHero(ctx) {
  const { post, signal } = ctx;
  return shell(
    ctx,
    `${BANDS}
.headline{font-size:12.6cqw;line-height:.92;letter-spacing:-.055em;max-height:52cqw}
.copy{font-size:2.6cqw;max-width:70cqw;max-height:9cqw;opacity:.92}
.main{gap:3cqw}
.rule{height:.18cqw;background:currentColor;opacity:.3;margin-bottom:1cqw}`,
    `<div class="safe">${brandRow(ctx)}
<div class="main"><h1 class="headline fit" data-fit data-min="34">${headlineSignalLastWord(post.visual.headline, signal)}</h1></div>
<div class="foot" style="flex-direction:column;align-items:stretch;gap:2.4cqw"><div class="rule"></div><p class="copy fit" data-fit data-min="16">${subline(post)}</p>${ctaOutline(ctx)}</div></div>`
  );
}

// ── 5. statement-quote ───────────────────────────────────────────────────
// Das einzige zentrierte Layout — im Raster sofort unterscheidbar.
function statementQuote(ctx) {
  const { post, signal } = ctx;
  return shell(
    ctx,
    `${BANDS}
.safe{align-items:center;text-align:center}
.quote{font-family:${ctx.theme.headingFont};font-size:20cqw;line-height:.58;font-weight:900;color:${signal};margin-bottom:1cqw}
/* Als einziges zentriertes Layout behält es die Mitte — hier ist die Symmetrie
   die Silhouette, nicht ein Nebeneffekt kurzer Texte. */
.main{margin-bottom:auto;justify-items:center;gap:2.6cqw}
.headline{font-size:7.2cqw;line-height:1.06;max-height:30cqw;max-width:82cqw}
.copy{max-width:62cqw;max-height:8cqw;opacity:.85}
.foot{margin-top:0;justify-content:center}`,
    `<div class="safe">
<div class="main"><div class="quote">&ldquo;</div><h1 class="headline fit" data-fit data-min="28">${headline(post)}</h1><p class="copy fit" data-fit data-min="15">${subline(post)}</p>${ctaChip(ctx)}</div>
<div class="foot">${logoMark(ctx, { w: 13, h: 6.4, align: "center" })}</div></div>`
  );
}

// ── 6. accent-geometric ──────────────────────────────────────────────────
// Reine CSS-Geometrie, das einzige rechtsbündige Layout.
function accentGeometric(ctx) {
  const { post, signal, signalFlaechig, ink } = ctx;
  // Flächendeckel: die Scheibe ist das größte Signalelement im ganzen System
  // (~45 % der Fläche). Verträgt das Signal keine großen Flächen — Neon-CTA-Töne
  // etwa —, schrumpft sie auf ein Akzentelement statt eines Farbfelds.
  const d = signalFlaechig ? 70 : 35;
  const off = signalFlaechig ? { top: -23, right: -19 } : { top: -11, right: -10 };
  return shell(
    ctx,
    `${BANDS}
.disc{position:absolute;width:${d}cqw;height:${d}cqw;border-radius:50%;background:${signal};top:${off.top}cqw;right:${off.right}cqw;opacity:.92}
.ring{position:absolute;width:39cqw;height:39cqw;border-radius:50%;border:.2cqw solid ${ink}33;left:-13cqw;bottom:-11cqw}
.safe{align-items:flex-end;text-align:right}
.main{justify-items:end;gap:2.4cqw}
.headline{font-size:8.2cqw;max-height:32cqw;max-width:78cqw}
.copy{max-width:60cqw;max-height:9cqw;opacity:.9}
.foot{justify-content:flex-end}
.brand-row{width:100%}`,
    `<div class="disc"></div><div class="ring"></div>
<div class="safe">${brandRow(ctx)}
<div class="main"><h1 class="headline fit" data-fit data-min="28">${headline(post)}</h1><p class="copy fit" data-fit data-min="15">${subline(post)}</p></div>
<div class="foot">${ctaChip(ctx)}</div></div>`
  );
}

// ── 7. logo-monogram ─────────────────────────────────────────────────────
// Logo (oder Initialen) als übergroßes Grafikelement, das aus dem Bild läuft.
function logoMonogram(ctx) {
  const { post, logo, company, ink } = ctx;
  // Die Riesen-Marke ist ein DEKORATIVES Element bei 10 % Deckkraft — hier ist
  // die Monochrom-Reduktion gewollt (und unabhängig von der Logo-Fassung, die
  // logoMark() unten im Fuß korrekt und unverfälscht setzt).
  const markFilter = String(ink).toLowerCase() === "#ffffff" ? "brightness(0) invert(1)" : "brightness(0)";
  // theme.logoDarkPlate meldet genau den Fall, der hier schadet: ein Logo mit
  // eigener deckender Fläche und ohne helle Gegenfassung. Invertiert wird daraus
  // kein Monogramm, sondern ein grauer Kasten quer über die Fläche. Dann tragen
  // die Initialen die Rolle — sie sind ohnehin der vorgesehene Ersatz.
  const flaechenKasten = Boolean(ctx.theme?.logoDarkPlate);
  const mark = logo && !flaechenKasten
    ? `<img class="mark" src="${logo}" alt="" style="filter:${markFilter}">`
    : `<div class="mark mono">${escapeHtml(initials(company))}</div>`;
  return shell(
    ctx,
    `${BANDS}
.mark{position:absolute;right:-13cqw;bottom:-15cqw;width:84cqw;opacity:.13;pointer-events:none}
/* Kleiner und flacher angeschnitten als das Bildlogo: zwei Versalien bei 62cqw
   laufen seitlich aus dem Format und lesen sich als zufällige Blöcke. */
.mono{font-family:${ctx.theme.headingFont};font-size:36cqw;line-height:.78;font-weight:900;letter-spacing:-.06em;width:auto;right:-2cqw;bottom:-6cqw}
.main{max-width:72cqw;gap:2.4cqw}
.headline{font-size:8.4cqw;max-height:33cqw}
.copy{max-height:9cqw;opacity:.9}`,
    `${mark}
<div class="safe">${brandRow(ctx)}
<div class="main"><div class="bar"></div><h1 class="headline fit" data-fit data-min="28">${headline(post)}</h1><p class="copy fit" data-fit data-min="15">${subline(post)}</p></div>
<div class="foot">${ctaChip(ctx)}</div></div>`
  );
}

export const SOCIAL_LAYOUTS = {
  "photo-full": photoFull,
  "photo-split": photoSplit,
  "photo-frame": photoFrame,
  "type-hero": typeHero,
  "statement-quote": statementQuote,
  "accent-geometric": accentGeometric,
  "logo-monogram": logoMonogram,
};

// Jeder Archetyp aus lib/layout.js braucht einen Renderer — sonst fällt das
// erst beim Rendern der letzten Firma um 23 Uhr auf.
for (const { id } of LAYOUTS) {
  if (typeof SOCIAL_LAYOUTS[id] !== "function") {
    throw new Error(`social-layouts.js: kein Renderer für Layout "${id}".`);
  }
}
