/**
 * social-layouts.js — die sieben Motiv-Archetypen als HTML (1080x1080).
 *
 * Bewusst neben render.js, das mit Visitenkarten und Report schon genug trägt.
 * Welcher Archetyp ein Post bekommt, entscheidet lib/layout.js; welche Farben
 * dahinter liegen, löst render.js pro Colorway auf. Hier wird nur gezeichnet.
 *
 * Unterschieden wird zuerst über die Silhouette (Textlage, Bildbehandlung,
 * Logoposition) — nicht über Farbe. Auf Thumbnail-Größe registriert nur die
 * Silhouette, deshalb ist der Colorway nur der zweite Unterscheider.
 *
 * Jeder Renderer bekommt einen ctx:
 *   { post, company, theme, logo, hero, surface, ink, accent, ctaInk,
 *     logoFilter, logoPlatte }
 * `logo` ist bereits die zur Flächenlage passende Fassung (render.js wählt sie
 * aus asset_selection.logo_hell/logo_dunkel).
 *
 * Kein interner Tag (früher pillar_id als Eyebrow): die freigewordene Fläche
 * trägt jetzt echten Inhalt — Sub-Headline und einen CTA-Chip.
 */

import { LAYOUTS } from "./lib/layout.js";
import { escapeHtml } from "./lib/text.js";

/** Grobe Schriftgrad-Anpassung an die Textlänge — kein In-Page-JS nötig. */
const fit = (text, base) => {
  const n = String(text ?? "").length;
  return Math.round(n <= 24 ? base : n <= 40 ? base * 0.78 : n <= 60 ? base * 0.62 : base * 0.5);
};

function shell(theme, css, body) {
  return `<!doctype html>
<html><head><meta charset="utf-8">${theme.fontLinks}<style>
*{box-sizing:border-box}html,body{margin:0;width:1080px;height:1080px;overflow:hidden;font-family:${theme.bodyFont}}
.canvas{position:relative;width:1080px;height:1080px;overflow:hidden}
${css}
</style></head><body><div class="canvas">${body}</div></body></html>`;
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
function logoMark(ctx, { w = 150, h = 84, align = "left center" } = {}) {
  const { logo, company, ink, logoFilter = "none", logoPlatte = false } = ctx;
  if (logo) {
    const img = `<img src="${logo}" alt="${escapeHtml(company)}" style="width:${w}px;height:${h}px;object-fit:contain;object-position:${align};display:block;filter:${logoFilter}">`;
    if (logoPlatte) {
      return `<span style="display:inline-flex;background:#fff;border-radius:14px;padding:16px 20px;box-shadow:0 8px 24px #00000030">${img}</span>`;
    }
    return img;
  }
  return `<div style="color:${ink};font-weight:800;font-size:26px;letter-spacing:.04em;white-space:nowrap">${escapeHtml(company)}</div>`;
}

/** "EPS Electronic Products" → "EP" (nur für logo-monogram ohne Logo). */
function initials(company) {
  const words = String(company ?? "").trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "•";
}

/** Letztes Wort der Headline in Akzentfarbe — jedes Wort einzeln escapen. */
function headlineAccentLastWord(text, accent) {
  const words = String(text ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const last = words.pop();
  const head = words.map(escapeHtml).join(" ");
  return `${head}${head ? " " : ""}<span style="color:${accent}">${escapeHtml(last)}</span>`;
}

const headline = (post) => escapeHtml(post.visual.headline);
const subline = (post) => escapeHtml(post.visual.subline);

/**
 * CTA-Chip: echter Inhalt statt internem Tag. Gefüllte Pille im Akzent mit
 * kontrastsicherer Textfarbe (ctaInk kommt aus render.js). Fehlt der CTA, nichts.
 */
function ctaChip(ctx, { size = 24 } = {}) {
  const cta = ctx.post.cta;
  if (!cta) return "";
  return `<span style="display:inline-flex;align-items:center;gap:12px;background:${ctx.accent};color:${ctx.ctaInk};font-size:${size}px;font-weight:800;letter-spacing:.01em;padding:15px 26px;border-radius:999px;line-height:1">${escapeHtml(cta)}<span style="font-weight:900">→</span></span>`;
}

/** Outline-CTA für Layouts, in denen ein gefüllter Chip zu laut wäre. */
function ctaOutline(ctx, { size = 23 } = {}) {
  const cta = ctx.post.cta;
  if (!cta) return "";
  return `<span style="display:inline-flex;align-items:center;gap:12px;border:2px solid ${ctx.ink};color:${ctx.ink};font-size:${size}px;font-weight:700;padding:13px 24px;border-radius:999px;line-height:1">${escapeHtml(cta)}<span style="opacity:.65">→</span></span>`;
}

// ── 1. photo-full ────────────────────────────────────────────────────────
// Foto in voller Sättigung, Scrim NUR hinter dem Text. Logo oben links.
function photoFull(ctx) {
  const { post, theme, hero, surface, ink } = ctx;
  const size = fit(post.visual.headline, 80);
  return shell(
    theme,
    `.bg{position:absolute;inset:0;background:url('${hero}') center/cover no-repeat}
.scrim{position:absolute;inset:0;background:linear-gradient(180deg,transparent 38%,${surface}cc 66%,${surface} 100%)}
.top{position:absolute;top:64px;left:64px;z-index:2}
.bottom{position:absolute;left:72px;right:72px;bottom:72px;z-index:2;color:${ink}}
.bar{width:64px;height:6px;background:${ctx.accent};border-radius:3px;margin-bottom:24px}
h1{font-family:${theme.headingFont};font-size:${size}px;line-height:1.02;font-weight:600;letter-spacing:-.03em;margin:0 0 20px;max-width:900px}
p{font-size:29px;line-height:1.32;margin:0 0 30px;max-width:820px;opacity:.94}`,
    `<div class="bg"></div><div class="scrim"></div>
<div class="top">${logoMark(ctx, { w: 150, h: 88 })}</div>
<div class="bottom"><div class="bar"></div><h1>${headline(post)}</h1><p>${subline(post)}</p>${ctaChip(ctx)}</div>`
  );
}

// ── 2. photo-split ───────────────────────────────────────────────────────
// Harter 55/45-Schnitt, kein Overlay aufs Foto, Akzentnaht. Logo unten rechts.
function photoSplit(ctx) {
  const { post, theme, hero, surface, ink, accent } = ctx;
  const size = fit(post.visual.headline, 66);
  return shell(
    theme,
    `.photo{position:absolute;top:0;left:0;right:0;height:560px;background:url('${hero}') center/cover no-repeat}
.seam{position:absolute;top:560px;left:0;right:0;height:10px;background:${accent}}
.panel{position:absolute;top:570px;left:0;right:0;bottom:0;background:${surface};color:${ink};padding:54px 72px 72px}
.bar{width:56px;height:6px;background:${accent};border-radius:3px;margin-bottom:22px}
h1{font-family:${theme.headingFont};font-size:${size}px;line-height:1.05;font-weight:600;letter-spacing:-.02em;margin:0 0 16px;max-width:840px}
p{font-size:27px;line-height:1.32;margin:0 0 28px;max-width:760px;opacity:.9}
.foot{position:absolute;left:72px;right:72px;bottom:56px;display:flex;align-items:center;justify-content:space-between;gap:24px}`,
    `<div class="photo"></div><div class="seam"></div>
<div class="panel"><div class="bar"></div><h1>${headline(post)}</h1><p>${subline(post)}</p></div>
<div class="foot">${ctaChip(ctx)}${logoMark(ctx, { w: 130, h: 60, align: "right center" })}</div>`
  );
}

// ── 3. photo-frame ───────────────────────────────────────────────────────
// Anzeigen-Anmutung: gerundete Foto-Karte in Duotone, Headline darunter.
function photoFrame(ctx) {
  const { post, theme, hero, surface, ink, accent } = ctx;
  const size = fit(post.visual.headline, 62);
  return shell(
    theme,
    `.canvas{background:${surface};color:${ink}}
.frame{position:absolute;top:64px;left:64px;width:952px;height:520px;border-radius:26px;overflow:hidden;box-shadow:0 26px 64px #0000002e}
.frame .img{position:absolute;inset:0;background:url('${hero}') center/cover no-repeat;filter:grayscale(1) contrast(1.08)}
.frame .tint{position:absolute;inset:0;background:${accent};mix-blend-mode:multiply;opacity:.82}
.frame .lift{position:absolute;inset:0;background:${surface};mix-blend-mode:screen;opacity:.18}
.body{position:absolute;left:72px;right:72px;top:636px}
.bar{width:64px;height:6px;background:${accent};border-radius:3px;margin-bottom:24px}
h1{font-family:${theme.headingFont};font-size:${size}px;line-height:1.06;font-weight:600;letter-spacing:-.02em;margin:0 0 16px;max-width:900px}
p{font-size:26px;line-height:1.32;margin:0;max-width:820px;opacity:.85}
.foot{position:absolute;left:72px;right:72px;bottom:60px;display:flex;align-items:center;justify-content:space-between;gap:24px}`,
    `<div class="frame"><div class="img"></div><div class="tint"></div><div class="lift"></div></div>
<div class="body"><div class="bar"></div><h1>${headline(post)}</h1><p>${subline(post)}</p></div>
<div class="foot">${ctaChip(ctx)}${logoMark(ctx, { w: 132, h: 62 })}</div>`
  );
}

// ── 4. type-hero ─────────────────────────────────────────────────────────
// Reine Typografie, Headline riesig oben, letztes Wort im Akzent.
function typeHero(ctx) {
  const { post, theme, surface, ink, accent } = ctx;
  const size = fit(post.visual.headline, 128);
  return shell(
    theme,
    // Flex-Verteilung statt fester Positionen: eine einzeilige Headline würde
    // sonst ein Loch in der Bildmitte hinterlassen.
    `.canvas{background:${surface};color:${ink};padding:72px;display:flex;flex-direction:column}
.head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px}
.bar{width:72px;height:8px;background:${accent};border-radius:4px;margin-top:12px}
.mid{flex:1;display:flex;align-items:center}
h1{font-family:${theme.headingFont};font-size:${size}px;line-height:.95;font-weight:600;letter-spacing:-.04em;margin:0}
.rule{width:40%;height:2px;background:${ink};opacity:.3;margin-bottom:24px}
p{font-size:31px;line-height:1.3;margin:0 0 30px;max-width:820px;opacity:.92}`,
    `<div class="head"><div class="bar"></div>${logoMark(ctx, { w: 140, h: 78, align: "right center" })}</div>
<div class="mid"><h1>${headlineAccentLastWord(post.visual.headline, accent)}</h1></div>
<div class="foot"><div class="rule"></div><p>${subline(post)}</p>${ctaOutline(ctx)}</div>`
  );
}

// ── 5. statement-quote ───────────────────────────────────────────────────
// Das einzige zentrierte Layout — im Raster sofort unterscheidbar.
function statementQuote(ctx) {
  const { post, theme, surface, ink, accent } = ctx;
  const size = fit(post.visual.headline, 70);
  return shell(
    theme,
    // Anführungszeichen im Fluss statt absolut: als freischwebendes Element am
    // Rand liest es sich nicht als Zitatzeichen, sondern als Bildfehler.
    `.canvas{background:${surface};color:${ink};display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:96px}
.quote{font-family:${theme.headingFont};font-size:180px;line-height:.62;font-weight:700;color:${accent};opacity:.36;margin-bottom:16px}
h1{font-family:${theme.headingFont};font-size:${size}px;line-height:1.14;font-weight:600;letter-spacing:-.02em;margin:0 0 26px;max-width:860px}
p{font-size:27px;line-height:1.35;margin:0 0 34px;max-width:680px;opacity:.85}
.brand{position:absolute;left:0;right:0;bottom:64px;display:flex;justify-content:center}`,
    `<div class="quote">&ldquo;</div>
<h1>${headline(post)}</h1><p>${subline(post)}</p>${ctaChip(ctx)}
<div class="brand">${logoMark(ctx, { w: 128, h: 58, align: "center" })}</div>`
  );
}

// ── 6. accent-geometric ──────────────────────────────────────────────────
// Reine CSS-Geometrie, das einzige rechtsbündige Layout.
function accentGeometric(ctx) {
  const { post, theme, surface, ink, accent, accentFlaechig = true } = ctx;
  const size = fit(post.visual.headline, 74);
  // Flächendeckel: die Scheibe ist das größte Akzentelement im ganzen System
  // (~45 % der Fläche). Verträgt der Akzent keine großen Flächen — Neon-CTA-Töne
  // etwa —, schrumpft sie auf ein Akzentelement statt eines Farbfelds.
  const d = accentFlaechig ? 760 : 380;
  const off = accentFlaechig ? { top: -250, right: -210 } : { top: -120, right: -110 };
  return shell(
    theme,
    `.canvas{background:${surface};color:${ink}}
.disc{position:absolute;width:${d}px;height:${d}px;border-radius:50%;background:${accent};top:${off.top}px;right:${off.right}px;opacity:.9}
.ring{position:absolute;width:420px;height:420px;border-radius:50%;border:2px solid ${ink}33;left:-140px;bottom:-120px}
.top{position:absolute;top:64px;left:64px;z-index:2}
.body{position:absolute;left:72px;right:72px;bottom:72px;z-index:2;text-align:right;display:flex;flex-direction:column;align-items:flex-end}
h1{font-family:${theme.headingFont};font-size:${size}px;line-height:1.05;font-weight:600;letter-spacing:-.03em;margin:0 0 18px;max-width:860px}
p{font-size:28px;line-height:1.32;margin:0 0 28px;max-width:660px;opacity:.9}`,
    `<div class="disc"></div><div class="ring"></div>
<div class="top">${logoMark(ctx, { w: 140, h: 78 })}</div>
<div class="body"><h1>${headline(post)}</h1><p>${subline(post)}</p>${ctaChip(ctx)}</div>`
  );
}

// ── 7. logo-monogram ─────────────────────────────────────────────────────
// Logo (oder Initialen) als übergroßes Grafikelement, das aus dem Bild läuft.
function logoMonogram(ctx) {
  const { post, theme, logo, company, surface, ink, accent } = ctx;
  const size = fit(post.visual.headline, 76);
  // Die Riesen-Marke ist ein DEKORATIVES Element bei 10 % Deckkraft — hier ist
  // die Monochrom-Reduktion gewollt (und unabhängig von der Logo-Fassung, die
  // logoMark() unten im Fuß korrekt und unverfälscht setzt).
  const markFilter = String(ink).toLowerCase() === "#ffffff" ? "brightness(0) invert(1)" : "brightness(0)";
  const mark = logo
    ? `<img class="mark" src="${logo}" alt="" style="filter:${markFilter}">`
    : `<div class="mark mono">${escapeHtml(initials(company))}</div>`;
  return shell(
    theme,
    `.canvas{background:${surface};color:${ink}}
.mark{position:absolute;right:-140px;bottom:-160px;width:900px;opacity:.10;pointer-events:none}
.mono{font-family:${theme.headingFont};font-size:660px;line-height:.8;font-weight:800;letter-spacing:-.06em;width:auto;right:-60px;bottom:-190px}
.body{position:absolute;left:72px;right:300px;top:50%;transform:translateY(-50%);z-index:2}
h1{font-family:${theme.headingFont};font-size:${size}px;line-height:1.04;font-weight:600;letter-spacing:-.03em;margin:0 0 20px}
p{font-size:28px;line-height:1.32;margin:0 0 30px;opacity:.9}
.bar{width:56px;height:6px;background:${accent};border-radius:3px;margin-bottom:26px}
.foot{position:absolute;left:72px;bottom:72px;z-index:2}`,
    `${mark}
<div class="body"><div class="bar"></div><h1>${headline(post)}</h1><p>${subline(post)}</p>${ctaChip(ctx)}</div>
<div class="foot">${logoMark(ctx, { w: 150, h: 72 })}</div>`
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
