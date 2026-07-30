/**
 * deck-slides.js — HTML-Builder für das Pitch-Deck (1920×1080-Folien).
 *
 * Portiert die Folienmuster aus "Präsentations Template/Marketingkonzept
 * EPS.dc.html" (Referenz, wird nie angefasst) in datengetriebene Funktionen.
 * Absender-Branding: Immersive Markets (Ink/Lime/Moss/Bone, Archivo
 * Expanded/Archivo/Martian Mono, harte Winkel, Lime sparsam). Das Kunden-CI
 * erscheint NUR in den Mockup-Folien und als Logo auf dem Deckblatt.
 *
 * Reine String-Builder ohne I/O — deck.js kümmert sich um Dateien und PDF.
 */

import { escapeHtml, PLATFORM_LABEL } from "./lib/text.js";
import { formatDayShort, isoWeek, formatDateDe } from "./lib/dates.js";

// ── Immersive-Markets-Designsystem (fix, kein Kunden-CI) ─────────────────

export const IM = {
  ink: "#111110",
  lime: "#C9F24A",
  moss: "#4B4E3C",
  bone: "#F2F0E9",
  bone2: "#e7e4dc",
  line: "#d6d2c6",
  greyOnInk: "#8f9182",
  textOnInk: "#c8c9bf",
  greyLabel: "#a09c8e",
  noteGrey: "#7d7a6d",
};

/**
 * Kanal-Logo als <img> aus ctx.platformLogos (SVG-data-URI, von deck.js gesetzt).
 * Ersetzt die ausgeschriebenen Plattformnamen als Beschriftung. Fällt auf den
 * Textnamen zurück, falls das Logo mal fehlt (alte Deck-Aufrufe ohne Logos).
 */
function platformLogo(ctx, platform, { size = 30 } = {}) {
  const src = ctx.platformLogos?.[platform];
  const label = PLATFORM_LABEL[platform] || platform;
  if (!src) return `<span style="font-family:var(--fx);font-weight:800">${escapeHtml(label)}</span>`;
  return `<img src="${src}" alt="${escapeHtml(label)}" width="${size}" height="${size}" style="display:block;width:${size}px;height:${size}px">`;
}

/** Logo + Name nebeneinander — für lehrende Header (Kanal-Matrix, Mockups). */
function platformTag(ctx, platform, { size = 30, color = "inherit", gap = 12 } = {}) {
  const label = PLATFORM_LABEL[platform] || platform;
  return `<span style="display:inline-flex;align-items:center;gap:${gap}px;color:${color}">${platformLogo(ctx, platform, { size })}<span style="font-family:var(--fx);font-weight:800">${escapeHtml(label)}</span></span>`;
}
// Akzent-Zyklus für Karten-Reihen (Pillars, SWOT, Ablauf).
const ACCENTS = ["var(--lime)", "var(--moss)", "var(--ink)", "#8a8d76", "#c9cbbe"];

export function deckHelmet(customerFontLinks = "") {
  return `<helmet>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700&family=Archivo+Expanded:wght@500;600;700;800;900&family=Martian+Mono:wght@400;500;600&display=swap" rel="stylesheet">
${customerFontLinks}
<style>
  :root{
    --ink:${IM.ink}; --lime:${IM.lime}; --moss:${IM.moss}; --bone:${IM.bone}; --bone2:${IM.bone2}; --line:${IM.line};
    --fx:'Archivo Expanded',sans-serif; --fb:'Archivo',sans-serif; --fm:'Martian Mono',ui-monospace,monospace;
    --px:112px; --py:92px;
    --t-hero:120px; --t-title:66px; --t-sub:38px; --t-lead:30px; --t-body:25px; --t-label:24px;
  }
  *{margin:0;box-sizing:border-box}
  html,body{height:100%}
  body{font-family:var(--fb);color:var(--ink);background:#000;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
  h1,h2,h3{text-wrap:balance} p{text-wrap:pretty}
</style>
</helmet>`;
}

// ── Shared Helpers ───────────────────────────────────────────────────────

const esc = escapeHtml;

function slide(label, notes, style, body) {
  return `  <section data-label="${esc(label)}" data-speaker-notes="${esc(notes)}" style="${style}">
${body}
  </section>`;
}

const BONE_SLIDE = `position:relative;display:flex;flex-direction:column;background:var(--bone);color:var(--ink);font-family:var(--fb);padding:var(--py) var(--px);overflow:hidden`;
const INK_SLIDE = `position:relative;display:flex;flex-direction:column;background:var(--ink);color:var(--bone);font-family:var(--fb);padding:var(--py) var(--px);overflow:hidden`;

/** Kopfzeile einer Content-Folie: Kicker — Linie — rechtes Label + Titel. */
function contentHeader(kicker, rightLabel, title, marginBottom = 34) {
  return `    <div style="margin-bottom:${marginBottom}px">
      <div style="display:flex;align-items:baseline;gap:20px;margin-bottom:16px"><div style="font-family:var(--fm);font-size:var(--t-label);letter-spacing:.2em;color:var(--moss)">${esc(kicker)}</div><div style="flex:1;height:1px;background:var(--line)"></div><div style="font-family:var(--fm);font-size:20px;letter-spacing:.16em;color:${IM.greyLabel}">${esc(rightLabel)}</div></div>
      <h2 style="font-family:var(--fx);font-weight:800;font-size:var(--t-title);line-height:1;text-transform:uppercase;letter-spacing:-.01em;margin:0">${esc(title)}</h2>
    </div>`;
}

/** ANNAHME/HINWEIS-Zeile am Folienfuß. */
function noteLine(badge, text, marginTop = 18) {
  return `<div style="display:flex;align-items:center;gap:12px;margin-top:${marginTop}px;font-family:var(--fm);font-size:19px;letter-spacing:.03em;color:${IM.noteGrey}"><span style="background:var(--lime);color:var(--ink);padding:2px 9px;font-weight:600">${esc(badge)}</span> ${esc(text)}</div>`;
}

/** Text mit Signal-Block-Hervorhebung (Lime hinter der Wortgruppe). */
function signalBlock(text, highlight) {
  if (!highlight || !text.includes(highlight)) return esc(text);
  const [before, ...rest] = text.split(highlight);
  return `${esc(before)}<span style="background:var(--lime);color:var(--ink);padding:0 .1em">${esc(highlight)}</span>${esc(rest.join(highlight))}`;
}

/** Nummern-Badge im Lime-Stroke-Stil (auf hellem Grund). */
function strokeNumber(n, size = 42) {
  return `<span style="font-family:var(--fx);font-weight:900;font-size:${size}px;color:var(--lime);-webkit-text-stroke:1.2px var(--moss);line-height:1">${String(n).padStart(2, "0")}</span>`;
}

function imMark(size = 56, fontSize = 24, invert = false) {
  const bg = invert ? "var(--ink)" : "var(--lime)";
  const fg = invert ? "var(--lime)" : "var(--ink)";
  return `<div style="width:${size}px;height:${size}px;background:${bg};color:${fg};font-family:var(--fx);font-weight:800;font-size:${fontSize}px;display:flex;align-items:center;justify-content:center;letter-spacing:-.02em">IM</div>`;
}

/** Firmenname zweizeilig gebrochen, letzte "Zeile"-Wortgruppe im Signal-Block. */
function heroName(name) {
  const words = name.split(/\s+/).filter(Boolean);
  const size = name.length > 24 ? 96 : name.length > 16 ? 108 : 120;
  if (words.length === 1) {
    return { html: `<span style="background:var(--lime);color:var(--ink);padding:0 .12em">${esc(name)}</span>`, size };
  }
  const split = Math.ceil(words.length / 2);
  const first = words.slice(0, split).join(" ");
  const restWords = words.slice(split);
  const last = restWords.pop();
  const mid = restWords.length ? `${esc(restWords.join(" "))} ` : "";
  return {
    html: `${esc(first)}<br>${mid}<span style="background:var(--lime);color:var(--ink);padding:0 .12em">${esc(last)}</span>`,
    size,
  };
}

const NUM_WORDS = { 1: "Eine", 2: "Zwei", 3: "Drei", 4: "Vier", 5: "Fünf", 6: "Sechs", 7: "Sieben" };

/** Kapitel-Definitionen: Divider-Copy und Inhaltsverzeichnis, deterministisch. */
export function buildChapters(ctx) {
  const short = ctx.input.company.short_name;
  const pillarCount = ctx.pkg.strategy.content_pillars.length;
  const pillarWord = NUM_WORDS[pillarCount] || String(pillarCount);
  return [
    { kicker: "STATUS QUO", tocTitle: "Status quo", tocDesc: "Audit & SWOT der aktuellen Kommunikation", title: `Wo ${short}<br>heute steht`, lead: "Bestandsaufnahme von Marke, Kanälen und bisheriger Kommunikation — ehrlich und ohne Schönfärberei." },
    { kicker: "STRATEGISCHE ZIELSETZUNG", tocTitle: "Strategische Zielsetzung", tocDesc: "Vier Ziele mit passenden Kennzahlen", title: "Klare Ziele,<br>klare Kennzahlen", lead: "Vier priorisierte Ziele, abgeleitet aus dem Status quo — jedes mit Kennzahlen, an denen sich Erfolg messen lässt." },
    { kicker: "KANALSTRATEGIE", tocTitle: "Kanalstrategie", tocDesc: "LinkedIn, Instagram & Facebook im Zusammenspiel", title: "Drei Kanäle,<br>klare Rollen", lead: "LinkedIn, Instagram und Facebook — jeder mit eigener Aufgabe, Zielgruppe und Tonalität, aber einer gemeinsamen Story." },
    { kicker: "CONTENTSCHWERPUNKTE", tocTitle: "Contentschwerpunkte", tocDesc: `${pillarWord} Content-Pillars als System`, title: `${pillarWord} Content-<br>Pillars`, lead: "Ein System aus Themensäulen — damit jeder Beitrag ein Ziel hat und die Marke über Zeit ein klares Profil bekommt." },
    { kicker: "VIER-WOCHEN-CONTENTPLAN", tocTitle: "Vier-Wochen-Contentplan", tocDesc: "Konkreter Redaktionsplan über 4 Wochen", title: "Vom Plan<br>zum Beitrag", lead: "Ein konkreter Redaktionsplan über vier Wochen — mit realistischer Frequenz, Formatmix und ausgewogenen Contentschwerpunkten." },
    { kicker: "SOCIAL-MEDIA-BEISPIELE", tocTitle: "Social-Media-Beispiele", tocDesc: "Zwölf generierte Creatives im 4-Wochen-Kalender", title: "Zwölf Posts,<br>kein Copy-Paste", lead: `Vier Beiträge je Kanal — kanalgerecht in Tonalität, Format und CTA, als fertige KI-Motive im 4-Wochen-Kalender. Anschließend drei davon als Mockup im ${short}-Branding.` },
    { kicker: "NÄCHSTE SCHRITTE", tocTitle: "Nächste Schritte", tocDesc: "Zusammenfassung & Ablauf der Zusammenarbeit", title: "Von der Idee<br>zur Umsetzung", lead: "Was wir empfehlen — und wie eine Zusammenarbeit konkret abläuft, Schritt für Schritt." },
    { kicker: "KONTAKT", tocTitle: "Kontakt", tocDesc: "Visitenkarte & nächste Schritte", title: "", lead: "" },
  ];
}

// ── Folien ───────────────────────────────────────────────────────────────

function coverSlide(ctx) {
  const { pkg, input, imBrand, logo } = ctx;
  const hero = heroName(input.company.short_name);
  const now = new Date();
  const edition = `EDITION ${String(now.getMonth() + 1).padStart(2, "0")} · ${now.getFullYear()}`;
  const dateLabel = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", year: "numeric" }).format(now).toUpperCase();
  // Dunkle Deckfläche: `logo` ist bereits die Dunkel-Fassung aus lib/logo.js.
  // Der Aufhell-Filter kommt nur noch, wenn keine echte helle Fassung existiert
  // und das Logo eine Silhouette auf transparentem Grund ist — bringt es eigene
  // Fläche mit, stattdessen die weiße Platte, sonst wird es ein massiver Block.
  const logoStil = `height:46px;display:block;filter:${ctx.theme?.logoOnDark ?? "brightness(0) invert(1)"}`;
  const logoImg = logo
    ? (ctx.theme?.logoDarkPlate
        ? `<span style="display:inline-flex;background:#fff;border-radius:10px;padding:8px 12px"><img src="${logo}" alt="${esc(input.company.short_name)}" style="${logoStil}"></span>`
        : `<img src="${logo}" alt="${esc(input.company.short_name)}" style="${logoStil}">`)
    : "";
  return slide("Deckblatt", `Pitch-Einstieg: kurz vorstellen (${imBrand.person.name}, ${imBrand.brand.name}), dann die Leitidee setzen. Nicht das ganze Deck ankündigen, nur den roten Faden.`,
    `${INK_SLIDE};justify-content:space-between`,
    `    <div style="position:absolute;top:0;right:0;width:520px;height:100%;background:linear-gradient(90deg,transparent,rgba(201,242,74,0.04));pointer-events:none"></div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;position:relative;z-index:1">
      <div style="display:flex;align-items:center;gap:16px">${imMark(60, 26)}<div style="font-family:var(--fx);font-weight:700;font-size:22px;letter-spacing:.14em;line-height:1.05">${esc(imBrand.brand.name.toUpperCase()).replace(/ /, "<br>")}</div></div>
      <div style="font-family:var(--fm);font-size:var(--t-label);letter-spacing:.2em;color:${IM.greyOnInk};text-align:right;line-height:1.6">PITCH · MARKETINGKONZEPT<br>${esc(edition)}</div>
    </div>
    <div style="position:relative;z-index:1">
      <div style="font-family:var(--fm);font-size:var(--t-label);letter-spacing:.24em;color:var(--lime);margin-bottom:28px">MARKETINGKONZEPT FÜR</div>
      <h1 style="font-family:var(--fx);font-weight:900;font-size:${hero.size}px;line-height:.9;letter-spacing:-.02em;text-transform:uppercase;margin:0">${hero.html}</h1>
      <p style="font-family:var(--fb);font-weight:400;font-size:var(--t-lead);color:${IM.textOnInk};margin-top:34px;max-width:1100px">${esc(pkg.pitch.cover_subtitle)}</p>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;position:relative;z-index:1;border-top:1px solid #2b2b28;padding-top:26px">
      <div style="font-family:var(--fb);font-size:var(--t-body);line-height:1.5;color:${IM.textOnInk}">
        <div style="color:var(--bone);font-weight:600">${esc(imBrand.person.name)}</div>
        <div style="font-family:var(--fm);font-size:20px;letter-spacing:.06em;color:${IM.greyOnInk};margin-top:6px">${esc(imBrand.person.role)} · ${esc(imBrand.brand.name)} · ${esc(imBrand.person.email)}</div>
      </div>
      <div style="display:flex;align-items:center;gap:28px">
        <div style="font-family:var(--fm);font-size:20px;letter-spacing:.16em;color:${IM.greyOnInk}">${esc(dateLabel)}</div>
        ${logoImg}
      </div>
    </div>`);
}

function tocSlide(ctx, chapters) {
  // Die Umordnung macht `grid-auto-flow:column` unten: bei vier Zeilen füllt es
  // Spalte 1 mit 01–04 und Spalte 2 mit 05–08. Hier deshalb strikt in
  // Kapitelreihenfolge ausgeben — ein zusätzliches order-Array wäre eine zweite
  // Transposition und drehte die linke Spalte auf 01,05,02,06.
  const rows = chapters.map((ch, idx) => {
    const num = idx === 0
      ? `<span style="font-family:var(--fx);font-weight:800;font-size:40px;color:var(--lime);-webkit-text-stroke:1px var(--moss);min-width:74px">01</span>`
      : `<span style="font-family:var(--fx);font-weight:800;font-size:40px;color:var(--ink);min-width:74px">${String(idx + 1).padStart(2, "0")}</span>`;
    return `      <div style="display:flex;align-items:center;gap:26px;border-top:1px solid var(--line);padding:0 4px">${num}<div><div style="font-family:var(--fx);font-weight:700;font-size:30px;text-transform:uppercase;letter-spacing:.01em">${esc(ch.tocTitle)}</div><div style="font-size:20px;color:var(--moss);margin-top:2px">${esc(ch.tocDesc)}</div></div></div>`;
  }).join("\n");
  return slide("Inhalt", "Agenda in einem Satz: von der Bestandsaufnahme zur Umsetzung. Nicht vorlesen — auf Contentplan und Beispiele hinweisen, das ist der greifbare Teil.",
    BONE_SLIDE,
    `    <div style="display:flex;align-items:baseline;gap:24px;margin-bottom:56px">
      <div style="font-family:var(--fm);font-size:var(--t-label);letter-spacing:.22em;color:var(--moss)">INHALT</div>
      <div style="flex:1;height:2px;background:var(--ink)"></div>
      <div style="font-family:var(--fm);font-size:var(--t-label);letter-spacing:.22em;color:var(--moss)">08 KAPITEL</div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;grid-template-rows:repeat(4,1fr);gap:0 90px;flex:1;grid-auto-flow:column">
${rows}
    </div>`);
}

function dividerSlide(ctx, chapterIndex, chapters) {
  const ch = chapters[chapterIndex];
  const num = String(chapterIndex + 1).padStart(2, "0");
  return slide(`${num} · ${ch.tocTitle}`, `Kapitelwechsel zu ${ch.tocTitle}.`,
    `${INK_SLIDE};justify-content:center`,
    `    <div style="position:absolute;right:24px;bottom:-90px;font-family:var(--fx);font-weight:900;font-size:560px;line-height:.7;color:#1c1c19;z-index:0;letter-spacing:-.04em">${num}</div>
    <div style="position:absolute;top:var(--py);left:var(--px);right:var(--px);display:flex;justify-content:space-between;font-family:var(--fm);font-size:20px;letter-spacing:.2em;color:${IM.greyOnInk}"><span>${esc(ctx.imBrand.brand.name.toUpperCase())}</span><span>KAPITEL ${num} / 08</span></div>
    <div style="position:relative;z-index:1;max-width:1150px">
      <div style="font-family:var(--fm);font-size:var(--t-label);letter-spacing:.24em;color:var(--lime);margin-bottom:24px">${esc(ch.kicker)}</div>
      <h2 style="font-family:var(--fx);font-weight:900;font-size:112px;line-height:.94;text-transform:uppercase;letter-spacing:-.02em;margin:0">${ch.title}</h2>
      <p style="font-size:var(--t-lead);color:${IM.textOnInk};margin-top:30px;max-width:840px">${esc(ch.lead)}</p>
    </div>`);
}

const AREA_LABEL = {
  marktposition: "Marktposition & Wahrnehmung",
  kanaele: "Kommunikationskanäle",
  social_media: "Social-Media-Präsenz",
  content: "Contentqualität & Frequenz",
};
// Badge-Stile rotieren wie im Template: Lime, Moss, Ink, Outline.
const BADGE_STYLES = [
  "background:var(--lime);color:var(--ink)",
  "background:var(--moss);color:var(--bone)",
  "background:var(--ink);color:var(--lime)",
  "border:1.5px solid var(--ink);color:var(--ink)",
];

function auditSlide(ctx) {
  const { pkg, input } = ctx;
  const short = input.company.short_name;
  const auditMonth = (ctx.auditMeta?.created_at || new Date().toISOString()).slice(0, 7).split("-").reverse().join("/");
  const order = ["marktposition", "kanaele", "social_media", "content"];
  const byArea = Object.fromEntries(pkg.pitch.audit_observations.map((o) => [o.area, o]));
  const rows = order.map((area, i) => {
    const obs = byArea[area];
    if (!obs) return "";
    const borders = i === 0 ? "border-top:1px solid var(--ink)" : i === order.length - 1 ? "border-top:1px solid var(--line);border-bottom:1px solid var(--line)" : "border-top:1px solid var(--line)";
    return `      <div style="display:grid;grid-template-columns:360px 1fr 230px;gap:36px;align-items:center;padding:24px 0;${borders}">
        <div style="font-family:var(--fx);font-weight:700;font-size:25px;text-transform:uppercase;letter-spacing:.01em">${esc(AREA_LABEL[area])}</div>
        <div style="font-size:24px;color:#3a3a35;line-height:1.4">${esc(obs.finding)}</div>
        <div><span style="display:inline-block;font-family:var(--fm);font-size:20px;letter-spacing:.08em;padding:9px 16px;${BADGE_STYLES[i]};font-weight:600">${esc(obs.badge.toUpperCase())}</span></div>
      </div>`;
  }).join("\n");
  return slide("Audit", "Kernaussage: fachlich stark, aber als Marke kaum sichtbar. Auf die Social-Zeile zeigen — das ist der Hebel. Annahme klar benennen.",
    BONE_SLIDE,
    `${contentHeader("01 · STATUS QUO", "AUDIT", `Wo ${short} heute steht`, 40)}
    <div style="flex:1;display:flex;flex-direction:column">
${rows}
      <div style="margin-top:auto;display:flex;align-items:center;gap:28px;background:var(--ink);color:var(--bone);padding:28px 40px">
        <div style="font-family:var(--fx);font-weight:800;font-size:30px;text-transform:uppercase;letter-spacing:-.01em;line-height:1.05">${signalBlock(pkg.pitch.audit_conclusion.text, pkg.pitch.audit_conclusion.highlight)}</div>
      </div>
      ${noteLine("ANNAHME", `Ohne Analytics-Zugang basieren die Bewertungen auf öffentlicher Recherche (Website & Web-Suche, Stand ${auditMonth}).`)}
    </div>`);
}

const SWOT_META = [
  { key: "strengths", letter: "S", title: "Stärken", sub: "INTERN · POSITIV", badge: "background:var(--lime);color:var(--ink)", border: "var(--lime)" },
  { key: "weaknesses", letter: "W", title: "Schwächen", sub: "INTERN · NEGATIV", badge: "background:var(--moss);color:var(--bone)", border: "var(--moss)" },
  { key: "opportunities", letter: "O", title: "Chancen", sub: "EXTERN · POSITIV", badge: "background:var(--ink);color:var(--lime)", border: "var(--ink)" },
  { key: "threats", letter: "T", title: "Herausforderungen", sub: "EXTERN · RISIKO", badge: "background:#fff;border:2px solid var(--ink);color:var(--ink)", border: "#a09c8e" },
];

function swotSlide(ctx) {
  const cards = SWOT_META.map((meta) => {
    const items = ctx.pkg.pitch.swot[meta.key].map((item) =>
      `          <li style="display:flex;gap:12px"><span style="color:var(--moss)">—</span>${esc(item)}</li>`
    ).join("\n");
    return `      <div style="background:#fff;border:1px solid var(--line);border-top:4px solid ${meta.border};padding:26px 30px;display:flex;flex-direction:column">
        <div style="display:flex;align-items:center;gap:16px;margin-bottom:16px"><span style="width:46px;height:46px;${meta.badge};font-family:var(--fx);font-weight:800;font-size:24px;display:flex;align-items:center;justify-content:center">${meta.letter}</span><div><div style="font-family:var(--fx);font-weight:700;font-size:26px;text-transform:uppercase">${meta.title}</div><div style="font-family:var(--fm);font-size:18px;letter-spacing:.1em;color:${IM.greyLabel}">${meta.sub}</div></div></div>
        <ul style="list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:11px;font-size:23px;color:#333;line-height:1.3">
${items}
        </ul>
      </div>`;
  }).join("\n");
  return slide("SWOT", "SWOT als Landkarte lesen: links intern, rechts extern. Die Diagonale Schwächen→Chancen ist der eigentliche Auftrag — genau da setzt das Konzept an.",
    BONE_SLIDE,
    `${contentHeader("01 · STATUS QUO", "SWOT-ANALYSE", "Stärken treffen Chancen")}
    <div style="flex:1;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:24px">
${cards}
    </div>`);
}

function goalsSlide(ctx) {
  const cards = ctx.pkg.pitch.goals.map((goal, i) => {
    const inverted = i === 3;
    const cardStyle = inverted ? "background:var(--ink);color:var(--bone);border:1px solid var(--ink)" : "background:#fff;border:1px solid var(--line)";
    const num = inverted
      ? `<div style="font-family:var(--fx);font-weight:900;font-size:58px;color:var(--lime);line-height:1">${String(i + 1).padStart(2, "0")}</div>`
      : `<div style="font-family:var(--fx);font-weight:900;font-size:58px;color:var(--lime);-webkit-text-stroke:1.2px var(--moss);line-height:1">${String(i + 1).padStart(2, "0")}</div>`;
    const pills = goal.kpis.map((kpi) =>
      `<span style="font-family:var(--fm);font-size:18px;border:1px solid ${inverted ? "#3a3a35" : "var(--line)"};padding:5px 10px">${esc(kpi)}</span>`
    ).join("");
    return `      <div style="${cardStyle};padding:30px 26px;display:flex;flex-direction:column">
        ${num}
        <div style="font-family:var(--fx);font-weight:700;font-size:26px;text-transform:uppercase;margin-top:14px;line-height:1.08">${esc(goal.title)}</div>
        <p style="font-size:23px;color:${inverted ? IM.textOnInk : "#555"};line-height:1.34;margin-top:12px;flex:1">${esc(goal.description)}</p>
        <div style="border-top:1px solid ${inverted ? "#2b2b28" : "var(--line)"};padding-top:14px;margin-top:14px"><div style="font-family:var(--fm);font-size:18px;letter-spacing:.14em;color:${inverted ? IM.greyOnInk : IM.greyLabel};margin-bottom:10px">KENNZAHLEN</div><div style="display:flex;flex-wrap:wrap;gap:8px">${pills}</div></div>
      </div>`;
  }).join("\n");
  return slide("Ziele & KPIs", "Reihenfolge = Priorität. KPIs als Steuerungsgrößen benennen, nicht als Versprechen.",
    BONE_SLIDE,
    `${contentHeader("02 · ZIELSETZUNG", "4 ZIELE · 4 KENNZAHL-SETS", "Vier Ziele, die aufeinander einzahlen", 38)}
    <div style="flex:1;display:grid;grid-template-columns:repeat(4,1fr);gap:22px">
${cards}
    </div>
    ${noteLine("HINWEIS", "Kennzahlen sind Steuerungsgrößen — konkrete Zielwerte legen wir gemeinsam nach dem ersten Reporting-Zeitraum fest.", 20)}`);
}

/** cadence_per_week → lesbare Frequenz. */
export function formatCadence(cadence) {
  if (!cadence || cadence <= 0) return "nach Bedarf";
  if (cadence >= 1) {
    const lower = Math.floor(cadence);
    const upper = Math.ceil(cadence);
    return lower === upper ? `${lower}× / Woche` : `${lower}–${upper}× / Woche`;
  }
  const monthly = Math.round(cadence * 4.33);
  return `≈${Math.max(monthly, 1)}× / Monat`;
}

function channelMatrixSlide(ctx) {
  const { pkg } = ctx;
  const channels = [...pkg.strategy.recommended_channels].sort((a, b) => a.priority - b.priority);
  const matrixByChannel = Object.fromEntries(pkg.pitch.channel_matrix.map((m) => [m.channel, m]));
  const headCells = channels.map((ch, i) => {
    const badge = i === 0
      ? `<div style="display:inline-block;font-family:var(--fm);font-size:17px;letter-spacing:.1em;background:var(--lime);color:var(--ink);padding:3px 9px;margin-top:8px;font-weight:600">LEITKANAL</div>`
      : `<div style="display:inline-block;font-family:var(--fm);font-size:17px;letter-spacing:.1em;color:${IM.greyOnInk};padding:3px 0;margin-top:8px">PRIORITÄT ${ch.priority}</div>`;
    return `      <div style="background:var(--ink);color:var(--bone);padding:20px 24px;border-left:1px solid #333"><div style="font-family:var(--fx);font-weight:800;font-size:30px;display:flex;align-items:center;gap:12px">${platformLogo(ctx, ch.channel, { size: 34 })}${PLATFORM_LABEL[ch.channel]}</div>${badge}</div>`;
  }).join("\n");
  const row = (label, values, bold = false) => {
    const cells = values.map((value, i) =>
      `      <div style="padding:16px 24px;line-height:1.3;border-top:1px solid var(--line);border-left:1px solid var(--line)${i === 0 ? ";background:#fbfaf5" : ""}${bold ? ";font-family:var(--fx);font-weight:600" : ""}">${esc(value)}</div>`
    ).join("\n");
    return `      <div style="padding:16px 20px;font-family:var(--fm);font-size:18px;letter-spacing:.08em;color:var(--moss);text-transform:uppercase;border-top:1px solid var(--line);display:flex;align-items:center">${esc(label)}</div>
${cells}`;
  };
  const get = (ch, key) => matrixByChannel[ch.channel]?.[key] ?? "—";
  return slide("Kanal-Matrix", "Matrix nicht Zeile für Zeile vorlesen. Highlight: der Leitkanal und die klaren Rollen. Frequenzen sind realistisch für einen Mittelständler ohne eigenes Social-Team.",
    BONE_SLIDE,
    `${contentHeader("03 · KANALSTRATEGIE", "KANAL-MATRIX", "Jeder Kanal mit eigener Aufgabe", 30)}
    <div style="flex:1;display:grid;grid-template-columns:230px 1fr 1fr 1fr;border:1px solid var(--ink);font-size:22px;grid-auto-rows:min-content">
      <div style="background:var(--ink)"></div>
${headCells}
${row("Strategische Rolle", channels.map((ch) => ch.role))}
${row("Zielgruppe", channels.map((ch) => get(ch, "audience")))}
${row("Kommunikatives Ziel", channels.map((ch) => get(ch, "goal")))}
${row("Contentformate", channels.map((ch) => get(ch, "formats")))}
${row("Frequenz", channels.map((ch) => formatCadence(ch.cadence_per_week)), true)}
${row("Typische CTA", channels.map((ch) => `„${get(ch, "cta")}“`))}
${row("Erfolgskennzahl", channels.map((ch) => get(ch, "kpi")))}
    </div>`);
}

function channelInterplaySlide(ctx) {
  const story = ctx.pkg.pitch.channel_story;
  const bars = ["var(--lime)", "var(--moss)", "var(--ink)"];
  const rows = story.adaptations.map((adaptation, i) => `        <div style="display:flex;align-items:stretch;gap:22px">
          <div style="width:12px;background:${bars[i % bars.length]}"></div>
          <div style="flex:1;background:#fff;border:1px solid var(--line);padding:22px 28px"><div style="display:flex;justify-content:space-between;align-items:center"><div style="display:flex;align-items:center;gap:12px;font-family:var(--fx);font-weight:700;font-size:25px">${platformLogo(ctx, adaptation.channel, { size: 30 })}<span style="text-transform:uppercase">${PLATFORM_LABEL[adaptation.channel]}</span></div><div style="font-family:var(--fm);font-size:18px;color:${IM.greyLabel}">${esc(adaptation.format_label.toUpperCase())}</div></div><p style="font-size:23px;color:#444;line-height:1.35;margin-top:8px">${esc(adaptation.text)}</p></div>
        </div>`).join("\n");
  return slide("Kanal-Zusammenspiel", "Wichtigstes Effizienz-Argument: nicht dreimal Arbeit, sondern einmal produzieren und kanalgerecht adaptieren.",
    BONE_SLIDE,
    `${contentHeader("03 · KANALSTRATEGIE", "ZUSAMMENSPIEL", "Einmal produzieren, dreimal erzählen")}
    <div style="flex:1;display:grid;grid-template-columns:380px 1fr;gap:44px;align-items:center">
      <div style="background:var(--ink);color:var(--bone);padding:38px 36px;display:flex;flex-direction:column;height:100%;justify-content:center">
        <div style="font-family:var(--fm);font-size:19px;letter-spacing:.16em;color:var(--lime);margin-bottom:18px">KERN-STORY</div>
        <div style="font-family:var(--fx);font-weight:800;font-size:34px;line-height:1.08;text-transform:uppercase">${esc(story.title)}</div>
        <p style="font-size:23px;color:${IM.textOnInk};line-height:1.4;margin-top:20px">${esc(story.text)}</p>
      </div>
      <div style="display:flex;flex-direction:column;gap:20px">
${rows}
      </div>
    </div>`);
}

function pillarsSlide(ctx) {
  const { pkg, input } = ctx;
  const pillars = pkg.strategy.content_pillars;
  const shareById = Object.fromEntries(input.content_pillars.map((p) => [p.id, p.share_percent]));
  const fallbackShare = Math.round(100 / pillars.length);
  const share = (p) => shareById[p.id] ?? fallbackShare;
  const cards = pillars.map((pillar, i) => {
    const inverted = i === 3 && pillars.length >= 4;
    const accent = ACCENTS[i % ACCENTS.length];
    const cardStyle = inverted
      ? `background:var(--ink);color:var(--bone);border:1px solid var(--ink);border-top:5px solid var(--lime)`
      : `background:#fff;border:1px solid var(--line);border-top:5px solid ${accent}`;
    const num = inverted
      ? `<div style="font-family:var(--fx);font-weight:900;font-size:46px;color:var(--lime);line-height:1">${String(i + 1).padStart(2, "0")}</div>`
      : `<div style="font-family:var(--fx);font-weight:900;font-size:46px;color:var(--lime);-webkit-text-stroke:1.2px var(--moss);line-height:1">${String(i + 1).padStart(2, "0")}</div>`;
    return `      <div style="${cardStyle};padding:26px 22px;display:flex;flex-direction:column">${num}<div style="font-family:var(--fx);font-weight:700;font-size:24px;text-transform:uppercase;margin-top:12px;line-height:1.06">${esc(pillar.name)}</div><p style="font-size:21px;color:${inverted ? IM.textOnInk : "#555"};line-height:1.32;margin-top:10px;flex:1">${esc(pillar.purpose)}</p><div style="font-family:var(--fm);font-size:17px;letter-spacing:.08em;color:${inverted ? "var(--lime)" : "var(--moss)"};border-top:1px solid ${inverted ? "#2b2b28" : "var(--line)"};padding-top:10px">CONTENT-ANTEIL · <b>${share(pillar)}%</b></div></div>`;
  }).join("\n");
  const barColors = ["var(--lime)", "var(--moss)", "var(--ink)", "#8a8d76", "#c9cbbe", "#e0ddd2"];
  const barSegments = pillars.map((pillar, i) =>
    `<div style="width:${share(pillar)}%;background:${barColors[i % barColors.length]}"></div>`
  ).join("");
  const numWord = NUM_WORDS[pillars.length] || String(pillars.length);
  return slide("Content-Pillars", "Pillars als System zeigen: Prozentwerte sind ein Vorschlag für den Content-Mix, kein Dogma.",
    BONE_SLIDE,
    `${contentHeader("04 · CONTENTSCHWERPUNKTE", "CONTENT-SYSTEM", `${numWord} Säulen, ein Profil`)}
    <div style="flex:1;display:grid;grid-template-columns:repeat(${pillars.length},1fr);gap:18px">
${cards}
    </div>
    <div style="display:flex;height:14px;margin-top:22px;border:1px solid var(--ink)">${barSegments}</div>
    <div style="font-family:var(--fm);font-size:19px;letter-spacing:.06em;color:${IM.noteGrey};margin-top:10px">EMPFOHLENER CONTENT-MIX — VORSCHLAG, MONATLICH JUSTIERBAR</div>`);
}

function pillarsDetailSlide(ctx) {
  const { pkg } = ctx;
  const pillars = pkg.strategy.content_pillars;
  const planByPillar = (id) => pkg.content_plan.filter((item) => item.pillar_id === id);
  const rows = pillars.map((pillar, i) => {
    const entries = planByPillar(pillar.id);
    const formats = [...new Set(entries.map((e) => e.format))].slice(0, 2).join(", ") || "Beitrag mit Visual";
    const cta = entries[0]?.cta || "Mehr erfahren";
    const topics = pillar.example_topics.slice(0, 2).join(", ");
    return `        <div style="display:grid;grid-template-columns:250px 1fr 1.3fr 0.9fr 170px;background:#fff;border:1px solid var(--line);border-left:6px solid ${ACCENTS[i % ACCENTS.length]};align-items:center;font-size:20px;line-height:1.28"><div style="font-family:var(--fx);font-weight:700;font-size:22px;text-transform:uppercase;padding:16px 18px">${esc(pillar.name)}</div><div style="padding:16px 18px;color:#555;border-left:1px solid var(--line)">${esc(firstWords(pillar.purpose, 6))}</div><div style="padding:16px 18px;color:#444;border-left:1px solid var(--line)">${esc(topics)}</div><div style="padding:16px 18px;color:#444;border-left:1px solid var(--line)">${esc(formats)}</div><div style="padding:16px 18px;color:#444;border-left:1px solid var(--line);font-size:18px">${esc(cta)}</div></div>`;
  }).join("\n");
  return slide("Pillars im Detail", "Detailtiefe für die Redaktion: zu jeder Säule konkrete Themen, Formate und ein klarer CTA — die Blaupause für den Contentplan.",
    BONE_SLIDE,
    `${contentHeader("04 · CONTENTSCHWERPUNKTE", "PILLARS IM DETAIL", "Von der Säule zum Beitrag", 26)}
    <div style="flex:1;display:flex;flex-direction:column;gap:12px">
      <div style="display:grid;grid-template-columns:250px 1fr 1.3fr 0.9fr 170px;gap:0;font-family:var(--fm);font-size:17px;letter-spacing:.1em;color:var(--moss);text-transform:uppercase;padding:0 4px"><div>Säule</div><div style="padding-left:18px">Ziel</div><div style="padding-left:18px">Beispiel-Themen</div><div style="padding-left:18px">Formate</div><div style="padding-left:18px">CTA</div></div>
      <div style="flex:1;display:flex;flex-direction:column;gap:10px">
${rows}
      </div>
    </div>
    ${noteLine("ANNAHME", "Themen sind Vorschläge auf Basis öffentlicher Inhalte — finale Auswahl im gemeinsamen Redaktions-Workshop.", 16)}`);
}

/** Erste n Wörter eines Texts (für enge Tabellenzellen). */
function firstWords(text, n) {
  const words = (text || "").split(/\s+/).filter(Boolean);
  return words.length <= n ? text : `${words.slice(0, n).join(" ")} …`;
}

/** Contentplan in Kalenderwochen gruppieren (Index 0-3 relativ zur ersten Woche). */
function groupPlanByWeek(contentPlan) {
  const sorted = [...contentPlan].sort((a, b) => a.date.localeCompare(b.date));
  const firstDate = new Date(`${sorted[0].date}T00:00:00Z`);
  // Auf Montag der ersten Woche normalisieren.
  const monday = new Date(firstDate);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const weeks = new Map();
  for (const item of sorted) {
    const idx = Math.floor((new Date(`${item.date}T00:00:00Z`) - monday) / (7 * 86_400_000));
    if (!weeks.has(idx)) weeks.set(idx, []);
    weeks.get(idx).push(item);
  }
  return [...weeks.entries()].sort(([a], [b]) => a - b).map(([idx, items]) => ({ idx, items }));
}

function planSlide(ctx, half) {
  const weeks = groupPlanByWeek(ctx.pkg.content_plan);
  const shown = half === 0 ? weeks.slice(0, 2) : weeks.slice(2, 4);
  const label = half === 0 ? "Woche 1 & 2" : "Woche 3 & 4";
  const blocks = shown.map(({ idx, items }, blockIndex) => {
    const kw = isoWeek(items[0].date);
    const range = `${formatDateDe(items[0].date).slice(0, 6)}–${formatDateDe(items[items.length - 1].date)}`;
    const bar = `      <div style="background:var(--ink);color:var(--lime);font-family:var(--fm);font-size:18px;letter-spacing:.12em;padding:8px 16px${blockIndex ? ";margin-top:10px" : ""}">WOCHE ${idx + 1} · KW ${kw} · ${range}</div>`;
    const rows = items.map((item) => `      <div style="display:grid;grid-template-columns:150px 150px 1fr 230px 200px;align-items:center;font-size:21px;border-bottom:1px solid var(--line);padding:13px 0"><div style="font-family:var(--fm);font-size:18px">${formatDayShort(item.date)}</div><div style="display:flex;align-items:center">${platformLogo(ctx, item.platform, { size: 30 })}</div><div style="padding-right:16px;color:#333">${esc(item.topic)}</div><div style="color:#555">${esc(item.format)}</div><div style="color:#555;font-size:19px">${esc(item.cta)}</div></div>`).join("\n");
    return `${bar}\n${rows}`;
  }).join("\n");
  return slide(`Contentplan W${half === 0 ? "1–2" : "3–4"}`, "Nicht jede Zeile vorlesen. Zeigen: jeder Kanal trägt seine Rolle, Datum, Format und CTA sind bewusst variiert.",
    BONE_SLIDE,
    `${contentHeader("05 · CONTENTPLAN", label.toUpperCase(), `Redaktionsplan · ${label}`, 24)}
    <div style="flex:1;display:flex;flex-direction:column">
      <div style="display:grid;grid-template-columns:150px 150px 1fr 230px 200px;font-family:var(--fm);font-size:17px;letter-spacing:.1em;color:var(--moss);text-transform:uppercase;padding:0 0 10px"><div>Datum</div><div>Kanal</div><div>Thema</div><div>Format</div><div>CTA</div></div>
${blocks}
    </div>`);
}

/**
 * 4-Wochen-Kalender: die zwölf fertigen Creatives auf ihren Terminen — nur die
 * Motive, kein Fließtext. Echtes Wochenraster (Mo–Fr × 4 Wochen); jeder Post
 * sitzt in seiner Wochentagsspalte, verankert über sein date.
 */
const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr"];

function calendarSlide(ctx) {
  const { pkg } = ctx;
  const weeks = groupPlanByWeek(pkg.social_posts).slice(0, 4);
  const dayCol = (iso) => {
    const wd = new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0=So..6=Sa
    return Math.min(Math.max(wd - 1, 0), 4); // Mo→0 … Fr→4, Wochenende an den Rand
  };
  const cardInner = (post) => `<div style="position:relative;width:158px;height:158px;border:1px solid var(--line);border-radius:8px;background:#f4f2ec url('${ctx.images.socialSrc(post)}') center/cover no-repeat;overflow:hidden;box-shadow:0 6px 18px #00000012">
        <div style="position:absolute;top:8px;left:8px;background:#fff;border-radius:7px;padding:5px;box-shadow:0 2px 8px #00000026;display:flex">${platformLogo(ctx, post.platform, { size: 24 })}</div>
        <div style="position:absolute;bottom:0;left:0;right:0;background:linear-gradient(transparent,#000000a6);color:#fff;font-family:var(--fm);font-size:14px;letter-spacing:.04em;padding:14px 10px 7px">${esc(formatDateDe(post.date))}</div>
      </div>`;

  const headerRow = `      <div style="display:grid;grid-template-columns:150px repeat(5,1fr);gap:16px;padding-bottom:12px">
        <div></div>
        ${WEEKDAYS.map((d) => `<div style="font-family:var(--fm);font-size:18px;letter-spacing:.14em;color:var(--moss);text-align:center">${d.toUpperCase()}</div>`).join("\n        ")}
      </div>`;

  const rows = weeks.map(({ idx, items }) => {
    const kw = isoWeek(items[0].date);
    const byCol = new Array(5).fill(null);
    for (const post of items) byCol[dayCol(post.date)] = post; // ein Slot je Tag
    const cells = byCol.map((post) =>
      `        <div style="display:flex;justify-content:center;align-items:center;min-height:158px">${post ? cardInner(post) : ""}</div>`
    ).join("\n");
    return `      <div style="display:grid;grid-template-columns:150px repeat(5,1fr);gap:16px;align-items:center;border-top:1px solid var(--line);padding:14px 0">
        <div style="display:flex;flex-direction:column;gap:6px"><div style="font-family:var(--fx);font-weight:800;font-size:25px">WOCHE ${idx + 1}</div><div style="font-family:var(--fm);font-size:16px;letter-spacing:.1em;color:${IM.greyLabel}">KW ${kw}</div></div>
${cells}
      </div>`;
  }).join("\n");

  return slide("4-Wochen-Kalender", "Zwölf fertige Creatives auf ihren Terminen — der greifbare Beweis, dass aus dem Plan echte Motive werden. Auf die kanaltypische Bildsprache je Logo hinweisen.",
    BONE_SLIDE,
    `${contentHeader("06 · SOCIAL-MEDIA-BEISPIELE", "4-WOCHEN-KALENDER", "Zwölf Motive, ein Fahrplan", 20)}
    <div style="flex:1;display:flex;flex-direction:column;justify-content:flex-start">
${headerRow}
${rows}
    </div>`);
}

/** Initialen für den Mockup-Avatar (max. 3 Zeichen). */
function initials(name) {
  const words = name.split(/\s+/).filter((w) => /^[a-zA-ZäöüÄÖÜ]/.test(w));
  return words.slice(0, 3).map((w) => w[0].toUpperCase()).join("") || name.slice(0, 3).toUpperCase();
}

/** Bauplan-Sidebar der Mockup-Folien. */
function mockupSidebar(ctx, post, extraRows = "") {
  const pillarName = ctx.pkg.strategy.content_pillars.find((p) => p.id === post.pillar_id)?.name || post.pillar_id;
  const row = (label, valueHtml, borders = "border-top:1px solid var(--line)") =>
    `        <div style="display:grid;grid-template-columns:210px 1fr;${borders}"><div style="font-family:var(--fm);font-size:18px;letter-spacing:.08em;color:var(--moss);text-transform:uppercase;padding:16px 0">${esc(label)}</div><div style="font-size:23px;padding:16px 0;line-height:1.35">${valueHtml}</div></div>`;
  return `      <div style="display:flex;flex-direction:column;gap:0">
${row("Content-Pillar", `<span style="font-weight:600">${esc(pillarName)}</span>`, "border-top:1px solid var(--ink)")}
${row("Layout", esc(post.visual.layout))}
${row("Hook", `„${esc(post.headline)}“`)}
${row("Motiv", `${esc(post.visual.headline)}${post.visual.subline ? ` — ${esc(post.visual.subline)}` : ""}`)}
${row("CTA", `<span style="background:var(--ink);color:var(--lime);padding:6px 14px;font-weight:600">${esc(post.cta)}</span>`, "border-top:1px solid var(--line);border-bottom:1px solid var(--line)")}
${extraRows}
        ${noteLine("HINWEIS", "Mockup zeigt Layout & Tonalität mit dem bereits generierten Motiv — Interaktionszahlen bewusst ausgelassen.", 22)}
      </div>`;
}

/** Text auf n Zeilen klemmen (Mockup-Body). */
function clamped(text, lines, fontSize, color = "#1a1a1a") {
  return `<p style="margin:0;display:-webkit-box;-webkit-line-clamp:${lines};-webkit-box-orient:vertical;overflow:hidden;font-size:${fontSize}px;line-height:1.5;color:${color}">${esc(text)}</p>`;
}

function pickMockupPost(ctx, platform) {
  const posts = ctx.pkg.social_posts.filter((p) => p.platform === platform);
  return posts.find((p) => p.visual.asset_path) || posts[0];
}

function mockupSlide(ctx, platform, mockupIndex) {
  const { theme, input } = ctx;
  const post = pickMockupPost(ctx, platform);
  const short = input.company.short_name;
  const pillarName = ctx.pkg.strategy.content_pillars.find((p) => p.id === post.pillar_id)?.name || post.pillar_id;
  const avatar = (size, fontSize) => `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${theme.primary};color:#fff;font-family:${theme.headingFont};font-weight:700;font-size:${fontSize}px;display:flex;align-items:center;justify-content:center;flex:none">${esc(initials(short))}</div>`;
  const img = ctx.images.socialSrc(post);
  const hashtags = post.hashtags?.length ? `<p style="margin:8px 0 0;color:${theme.primary};font-weight:600;font-size:18px">${esc(post.hashtags.join(" "))}</p>` : "";

  // Das Motiv ist quadratisch (1080×1080). Es als Quadrat (aspect-ratio 1/1) im
  // Frame zeigen → object-fit:cover beschneidet nichts. Frame-Breiten so wählen,
  // dass Bild + Chrome in die 1080px-Folienhöhe passen (align-items:center).
  const motiv = `<img src="${img}" alt="Motiv" style="width:100%;aspect-ratio:1/1;object-fit:cover;display:block">`;
  let frame;
  let columns;
  if (platform === "linkedin") {
    columns = "540px 1fr";
    frame = `      <div style="background:#fff;border:1px solid #dfe3e6;box-shadow:0 14px 40px rgba(0,0,0,.1);font-family:${theme.bodyFont};display:flex;flex-direction:column">
        <div style="display:flex;align-items:center;gap:14px;padding:18px 20px 10px">
          ${avatar(52, 19)}
          <div style="flex:1;min-width:0"><div style="font-family:${theme.headingFont};font-weight:500;font-size:19px;color:#111;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(input.company.name)}</div><div style="font-size:15px;color:#666;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(firstWords(input.company.description, 6))}</div><div style="font-size:14px;color:#888">Vorschau · Entwurf</div></div>
          <div style="font-family:${theme.headingFont};color:${theme.primary};font-weight:700;font-size:19px;flex:none">+ Folgen</div>
        </div>
        <div style="padding:2px 20px 12px">${clamped(post.body, 3, 18)}${hashtags}</div>
        ${motiv}
        <div style="display:flex;justify-content:space-around;padding:12px 20px;border-top:1px solid #e6e9ec;font-family:${theme.bodyFont};font-size:17px;color:#666;font-weight:500"><span>Gefällt mir</span><span>Kommentieren</span><span>Teilen</span><span>Senden</span></div>
      </div>`;
  } else if (platform === "instagram") {
    columns = "500px 1fr";
    const handle = slugHandle(short);
    frame = `      <div style="background:#fff;border:1px solid #dfe3e6;box-shadow:0 14px 40px rgba(0,0,0,.1);font-family:${theme.bodyFont};display:flex;flex-direction:column">
        <div style="display:flex;align-items:center;gap:12px;padding:14px 16px">
          ${avatar(44, 16)}
          <div style="flex:1;min-width:0;line-height:1.2"><div style="font-family:${theme.headingFont};font-weight:700;font-size:18px;color:#111">${esc(handle)}</div><div style="font-size:15px;color:#666;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(input.company.industry ?? "")}</div></div>
          <div style="font-weight:700;color:#333;letter-spacing:2px;flex:none">···</div>
        </div>
        ${motiv}
        <div style="display:flex;align-items:center;gap:20px;padding:14px 16px 8px;color:#222;font-size:24px"><span>♡</span><span>💬</span><span>↗</span><span style="margin-left:auto">⌁</span></div>
        <div style="padding:0 16px 16px">
          <div style="font-weight:700;margin-bottom:6px;font-size:15px;color:#666">Vorschau · Entwurf</div>
          <p style="margin:0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-size:16px;line-height:1.45;color:#1a1a1a"><span style="font-family:${theme.headingFont};font-weight:700">${esc(handle)}</span> ${esc(post.body)}</p>
        </div>
      </div>`;
  } else {
    columns = "540px 1fr";
    frame = `      <div style="background:#fff;border:1px solid #dfe3e6;box-shadow:0 14px 40px rgba(0,0,0,.1);font-family:${theme.bodyFont};display:flex;flex-direction:column">
        <div style="display:flex;align-items:center;gap:14px;padding:16px 18px 8px">
          ${avatar(48, 18)}
          <div style="flex:1;min-width:0"><div style="font-family:${theme.headingFont};font-weight:700;font-size:18px;color:#111;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(input.company.name)}</div><div style="font-size:14px;color:#666">Vorschau · Öffentlich</div></div>
        </div>
        <div style="padding:2px 18px 12px">${clamped(post.body, 3, 18)}</div>
        ${motiv}
        <div style="background:#f0f2f5;padding:12px 18px;border-top:1px solid #e0e3e6"><div style="font-family:var(--fm);font-size:14px;letter-spacing:.06em;color:#8a8f96">${esc(websiteHost(input.company.website))}</div><div style="font-family:${theme.headingFont};font-weight:700;font-size:19px;color:#111;margin-top:4px;line-height:1.2;${"display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden"}">${esc(post.visual.headline)}</div><div style="font-size:15px;color:#666;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(post.visual.subline || post.cta)}</div></div>
        <div style="display:flex;justify-content:space-around;padding:11px 18px;border-top:1px solid #e6e9ec;font-family:${theme.bodyFont};font-size:17px;color:#666;font-weight:600"><span>Gefällt mir</span><span>Kommentieren</span><span>Teilen</span></div>
      </div>`;
  }

  // Kanal-Logo als plastische Marke, rechts neben dem Titel (statt ausgeschriebenem Namen im Titel).
  const logoBadge = `    <div style="position:absolute;top:calc(var(--py) + 40px);right:var(--px);display:flex;align-items:center;gap:14px"><span style="font-family:var(--fm);font-size:18px;letter-spacing:.16em;color:${IM.greyLabel}">${esc(PLATFORM_LABEL[platform].toUpperCase())}</span>${platformLogo(ctx, platform, { size: 60 })}</div>`;
  return slide(`Mockup · ${PLATFORM_LABEL[platform]}`, `Mockup ${mockupIndex} im ${short}-Branding. Rechts der Bauplan: Pillar, Hook, Motiv, CTA — so bekommt die Redaktion alles an die Hand.`,
    BONE_SLIDE,
    `${logoBadge}
${contentHeader("06 · SOCIAL-MEDIA-BEISPIELE", `MOCKUP ${mockupIndex}`, `${firstWords(pillarName, 4)}`, 26)}
    <div style="flex:1;display:grid;grid-template-columns:${columns};gap:56px;align-items:center">
${frame}
${mockupSidebar(ctx, post)}
    </div>`);
}

function slugHandle(shortName) {
  return shortName.toLowerCase().replace(/[^a-z0-9äöüß]+/g, "_").replace(/^_+|_+$/g, "");
}

function websiteHost(website) {
  try {
    return new URL(website).host.replace(/^www\./, "").toUpperCase();
  } catch {
    return (website || "").toUpperCase();
  }
}

function summarySlide(ctx) {
  const { recommendations, closing } = ctx.pkg.pitch.summary;
  const items = recommendations.map((rec, i) => `      <div style="display:flex;gap:22px;align-items:flex-start;border-top:1px solid var(--ink);padding-top:20px">${strokeNumber(i + 1)}<div><div style="font-family:var(--fx);font-weight:700;font-size:27px;text-transform:uppercase">${esc(rec.title)}</div><p style="font-size:23px;color:#555;line-height:1.35;margin-top:8px">${esc(rec.text)}</p></div></div>`).join("\n");
  return slide("Zusammenfassung", "Die vier Empfehlungen sind die Kurzfassung des ganzen Decks. Die Abschlussbotschaft langsam sprechen, dann Pause.",
    BONE_SLIDE,
    `${contentHeader("07 · NÄCHSTE SCHRITTE", "ZUSAMMENFASSUNG", "Vier Empfehlungen auf den Punkt", 38)}
    <div style="flex:1;display:grid;grid-template-columns:1fr 1fr;gap:22px 40px;align-content:start">
${items}
    </div>
    <div style="margin-top:auto;display:flex;align-items:center;gap:30px;background:var(--ink);color:var(--bone);padding:34px 44px">
      <div style="font-family:var(--fx);font-weight:800;font-size:38px;text-transform:uppercase;letter-spacing:-.01em;line-height:1.05">${signalBlock(closing.text, closing.highlight)}</div>
    </div>`);
}

export const DEFAULT_PROCESS_STEPS = [
  { title: "Strategie & Feinabstimmung", text: "Ziele, Tonalität und Themen gemeinsam schärfen." },
  { title: "Redaktions­planung", text: "Monatlicher Contentplan je Kanal und Pillar." },
  { title: "Content­produktion", text: "Text, Grafik & Video — im Branding des Kunden." },
  { title: "Freigabe", text: "Kurze Freigabeschleife — Sie behalten die Kontrolle." },
  { title: "Veröffentlichung & Community", text: "Ausspielung, Monitoring und Antworten." },
  { title: "Reporting & Optimierung", text: "Kennzahlen auswerten — und zurück zu Schritt 1." },
];

function processSlide(ctx) {
  const steps = ctx.imBrand.process_steps ?? DEFAULT_PROCESS_STEPS;
  const cards = steps.map((step, i) => {
    const inverted = i === steps.length - 1;
    const accent = i === 0 || inverted ? "var(--lime)" : "var(--moss)";
    const cardStyle = inverted
      ? `background:var(--ink);color:var(--bone);border:1px solid var(--ink);border-top:5px solid ${accent}`
      : `background:#fff;border:1px solid var(--line);border-top:5px solid ${accent}`;
    const num = inverted
      ? `<div style="font-family:var(--fx);font-weight:900;font-size:44px;color:var(--lime);line-height:1">${String(i + 1).padStart(2, "0")}</div>`
      : `<div style="font-family:var(--fx);font-weight:900;font-size:44px;color:var(--lime);-webkit-text-stroke:1.2px var(--moss);line-height:1">${String(i + 1).padStart(2, "0")}</div>`;
    return `      <div style="${cardStyle};padding:26px 20px;display:flex;flex-direction:column">${num}<div style="font-family:var(--fx);font-weight:700;font-size:23px;text-transform:uppercase;margin-top:14px;line-height:1.1">${esc(step.title)}</div><p style="font-size:20px;color:${inverted ? IM.textOnInk : "#555"};line-height:1.3;margin-top:12px;flex:1">${esc(step.text)}</p></div>`;
  }).join("\n");
  return slide("Ablauf", "Sechs Schritte, ein Kreislauf: nach dem Reporting geht es zurück in die Optimierung. Übergang zur Kontaktfolie.",
    BONE_SLIDE,
    `${contentHeader("07 · NÄCHSTE SCHRITTE", "ABLAUF DER ZUSAMMENARBEIT", "So arbeiten wir zusammen", 44)}
    <div style="flex:1;display:grid;grid-template-columns:repeat(${steps.length},1fr);gap:14px">
${cards}
    </div>
    <div style="display:flex;align-items:center;gap:12px;margin-top:20px;font-family:var(--fm);font-size:20px;letter-spacing:.06em;color:${IM.noteGrey}"><span style="color:var(--moss)">↻</span> Ein Kreislauf, kein Einmalprojekt — jede Runde macht die nächste besser.</div>`);
}

/**
 * Pricing-Folie (Kapitel 07, vor Kontakt). Kernbotschaft: dieses Konzept war
 * kostenlos (0 €); die Umsetzung/Veröffentlichung/laufende Neu-Erstellung kostet
 * eine günstige Monatspauschale — keine Setup-Kosten, keine Mindestlaufzeit.
 * Zahlen als Konstante (immersive-markets.de/#preis), keine Live-Abfrage.
 */
export const IM_PRICING = {
  concept: { price: "0 €", label: "Dieses Konzept", note: "Marketingkonzept, 9 Posts, Flyer, Print-Vorlagen, Visitenkarten, private Landingpage & SEO/GEO-Check — in 24 h." },
  plans: [
    {
      name: "Online-Marketing-Management",
      price: "990 €",
      unit: "/ Monat",
      features: ["Alle digitalen Assets — laufend neu erstellt", "Menschliche Freigabe für jeden Beitrag", "Volle Nutzungsrechte an allen Inhalten"],
      highlight: true,
    },
    {
      name: "Full Service · Online + Print & Design",
      price: "1.990 €",
      unit: "/ Monat",
      features: ["Alles aus Online-Marketing-Management", "Print- & Design-Flatrate", "Flyer, Broschüren, Visitenkarten, Druckvorlagen"],
      highlight: false,
    },
  ],
  terms: "Keine Setup-Fee · Keine Mindestlaufzeit · Monatlich kündbar",
};

function pricingSlide(ctx) {
  const { input } = ctx;
  const short = input.company.short_name;
  const p = IM_PRICING;
  const planCard = (plan) => {
    const style = plan.highlight
      ? "background:var(--ink);color:var(--bone);border:2px solid var(--ink)"
      : "background:#fff;color:var(--ink);border:1px solid var(--line)";
    const badge = plan.highlight
      ? `<div style="position:absolute;top:-14px;left:34px;background:var(--lime);color:var(--ink);font-family:var(--fm);font-size:15px;letter-spacing:.1em;font-weight:600;padding:5px 14px;text-transform:uppercase">Empfehlung</div>`
      : "";
    const priceColor = plan.highlight ? "var(--lime)" : "var(--ink)";
    const featColor = plan.highlight ? IM.textOnInk : "#555";
    const feats = plan.features.map((f) =>
      `<div style="display:flex;gap:12px;align-items:flex-start;font-size:21px;line-height:1.3;color:${featColor}"><span style="color:var(--lime);font-weight:800;flex:none">→</span><span>${esc(f)}</span></div>`
    ).join("\n");
    return `      <div style="position:relative;${style};padding:40px 34px;display:flex;flex-direction:column;gap:18px">${badge}
        <div style="font-family:var(--fx);font-weight:700;font-size:24px;text-transform:uppercase;line-height:1.1;min-height:56px">${esc(plan.name)}</div>
        <div style="display:flex;align-items:baseline;gap:8px"><span style="font-family:var(--fx);font-weight:900;font-size:64px;letter-spacing:-.02em;color:${priceColor};line-height:1">${esc(plan.price)}</span><span style="font-family:var(--fm);font-size:22px;color:${plan.highlight ? IM.textOnInk : "var(--moss)"}">${esc(plan.unit)}</span></div>
        <div style="display:flex;flex-direction:column;gap:14px;margin-top:6px">${feats}</div>
      </div>`;
  };
  return slide("Investition", "Der Kern: das Konzept war gratis. Die laufende Umsetzung kostet eine planbare Monatspauschale — kein Setup, keine Bindung. Ehrlich und selbstbewusst vortragen.",
    BONE_SLIDE,
    `${contentHeader("07 · NÄCHSTE SCHRITTE", "INVESTITION", "Was Umsetzung kostet", 30)}
    <div style="flex:1;display:grid;grid-template-columns:0.8fr 1fr 1fr;gap:28px;align-items:stretch">
      <div style="background:var(--bone2);border:1px solid var(--line);border-top:6px solid var(--lime);padding:40px 34px;display:flex;flex-direction:column;gap:18px">
        <div style="font-family:var(--fx);font-weight:700;font-size:24px;text-transform:uppercase;line-height:1.1;min-height:56px">${esc(p.concept.label)}</div>
        <div style="display:flex;align-items:baseline;gap:8px"><span style="font-family:var(--fx);font-weight:900;font-size:64px;letter-spacing:-.02em;line-height:1">${esc(p.concept.price)}</span><span style="font-family:var(--fm);font-size:22px;color:var(--moss)">einmalig</span></div>
        <p style="font-size:20px;line-height:1.4;color:#555;margin-top:6px">${esc(p.concept.note)}</p>
        <div style="margin-top:auto;font-family:var(--fm);font-size:18px;letter-spacing:.04em;color:var(--moss);border-top:1px solid var(--line);padding-top:16px">Bereits erledigt — für ${esc(short)} kostenlos.</div>
      </div>
${p.plans.map(planCard).join("\n")}
    </div>
    ${noteLine("HINWEIS", p.terms, 22)}`);
}

function contactSlide(ctx) {
  const { imBrand, input } = ctx;
  const person = imBrand.person;
  const value = (v) => (v ? esc(v) : `<span style="color:${IM.greyLabel};font-size:17px">(Platzhalter — in im-brand.json ergänzen)</span>`);
  const contactRow = (label, valueHtml) =>
    `          <div style="display:flex;gap:14px"><span style="font-family:var(--fm);font-size:15px;letter-spacing:.12em;color:${IM.greyLabel};width:46px;padding-top:4px">${label}</span><span>${valueHtml}</span></div>`;
  const qr = ctx.imQr
    ? `<img src="${ctx.imQr}" alt="QR-Code" style="width:150px;height:150px;border:2px solid var(--ink);display:block;padding:8px;background:#fff"><div style="font-family:var(--fm);font-size:14px;letter-spacing:.1em;color:${IM.greyLabel};text-align:center;margin-top:8px">QR · WEBSITE</div>`
    : "";
  return slide("08 · Kontakt", "Abschluss & Visitenkarte. Persönlich schließen, auf QR-Code und Kontaktdaten verweisen.",
    `position:relative;display:grid;grid-template-columns:1fr 1fr;background:var(--ink);color:var(--bone);font-family:var(--fb);padding:var(--py) var(--px);gap:70px;align-items:center;overflow:hidden`,
    `    <div style="position:absolute;top:0;right:0;width:520px;height:100%;background:linear-gradient(90deg,transparent,rgba(201,242,74,0.04));pointer-events:none"></div>
    <div style="position:relative;z-index:1">
      <div style="font-family:var(--fm);font-size:var(--t-label);letter-spacing:.24em;color:var(--lime);margin-bottom:26px">KONTAKT · 08 / 08</div>
      <h2 style="font-family:var(--fx);font-weight:900;font-size:76px;line-height:.98;text-transform:uppercase;letter-spacing:-.02em;margin:0">Sprechen wir über<br>Ihre <span style="background:var(--lime);color:var(--ink);padding:0 .1em">Sichtbarkeit</span>.</h2>
      <p style="font-size:var(--t-lead);color:${IM.textOnInk};margin-top:30px;max-width:560px">Ein unverbindliches Erstgespräch genügt, um zu sehen, was für ${esc(input.company.short_name)} realistisch drin ist. Ich freue mich darauf.</p>
      <div style="display:flex;align-items:center;gap:16px;margin-top:60px">
        ${imMark(56, 24)}
        <div><div style="font-family:var(--fx);font-weight:700;font-size:20px;letter-spacing:.14em;line-height:1.05">${esc(imBrand.brand.name.toUpperCase())}</div><div style="font-family:var(--fm);font-size:18px;letter-spacing:.12em;color:var(--lime);margin-top:4px">${esc(imBrand.brand.claim.toUpperCase())}</div></div>
      </div>
    </div>
    <div style="position:relative;z-index:1;background:var(--bone);color:var(--ink);padding:46px 46px;display:flex;flex-direction:column">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid var(--ink);padding-bottom:22px">
        <div style="display:flex;align-items:center;gap:14px">${imMark(50, 21, true)}<div style="font-family:var(--fx);font-weight:700;font-size:19px;letter-spacing:.12em;line-height:1.1">${esc(imBrand.brand.name.toUpperCase()).replace(/ /, "<br>")}</div></div>
        <div style="font-family:var(--fm);font-size:16px;letter-spacing:.14em;color:var(--moss);text-align:right;padding-top:4px">${esc(imBrand.brand.claim.toUpperCase())}</div>
      </div>
      <div style="margin-top:28px">
        <div style="font-family:var(--fx);font-weight:800;font-size:40px;text-transform:uppercase;letter-spacing:-.01em;line-height:1">${esc(person.name)}</div>
        <div style="font-family:var(--fm);font-size:19px;letter-spacing:.08em;color:var(--moss);margin-top:8px">${esc(person.role.toUpperCase())}</div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 150px;gap:32px;margin-top:32px;align-items:end">
        <div style="display:flex;flex-direction:column;gap:14px;font-size:22px">
${contactRow("TEL", value(person.phone))}
${contactRow("MAIL", value(person.email))}
${contactRow("WEB", esc(imBrand.brand.website))}
${contactRow("IN", value(person.linkedin))}
${contactRow("ADR", value(person.address))}
        </div>
        <div style="width:150px">${qr}</div>
      </div>
    </div>`);
}

// ── Zusammenbau ──────────────────────────────────────────────────────────

export function buildDeckSections(ctx) {
  const chapters = buildChapters(ctx);
  return [
    coverSlide(ctx),
    tocSlide(ctx, chapters),
    dividerSlide(ctx, 0, chapters),
    auditSlide(ctx),
    swotSlide(ctx),
    dividerSlide(ctx, 1, chapters),
    goalsSlide(ctx),
    dividerSlide(ctx, 2, chapters),
    channelMatrixSlide(ctx),
    channelInterplaySlide(ctx),
    dividerSlide(ctx, 3, chapters),
    pillarsSlide(ctx),
    pillarsDetailSlide(ctx),
    dividerSlide(ctx, 4, chapters),
    planSlide(ctx, 0),
    planSlide(ctx, 1),
    dividerSlide(ctx, 5, chapters),
    calendarSlide(ctx),
    mockupSlide(ctx, "linkedin", 1),
    mockupSlide(ctx, "instagram", 2),
    mockupSlide(ctx, "facebook", 3),
    dividerSlide(ctx, 6, chapters),
    summarySlide(ctx),
    processSlide(ctx),
    pricingSlide(ctx),
    contactSlide(ctx),
  ];
}
