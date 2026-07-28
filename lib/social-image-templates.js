/**
 * lib/social-image-templates.js — zwölf reproduzierbare Bild-Vorlagen für die
 * KI-Bildgenerierung (OpenRouter Image API).
 *
 * Jede Vorlage ist ein festes Kompositions-Layout, dessen Prompt-Baustein
 * (`scaffold`) sich individuell justieren lässt, ohne die anderen elf zu
 * berühren. So bekommt man reproduzierbare Motive statt Zufallsbilder.
 *
 * `needsPhoto`   — Vorlage lebt von einem echten Kundenfoto (wird nur Posts mit
 *                  auflösbarem asset_path zugewiesen).
 * `fallbackLayout` — Archetyp aus lib/layout.js für den HTML-Renderer, falls die
 *                  KI-Generierung ausfällt (kein Key / --offline / Fehler).
 * `scaffold(post)` — der bildkompositorische Teil des Prompts (Marke kommt aus
 *                  dem separaten Brand-Block, siehe lib/social-image-prompt.js).
 *
 * Die Zuordnung (welcher Post welche Vorlage bekommt) ist deterministisch und
 * hängt allein von Foto-Verfügbarkeit + Firmenname ab — gleiche Firma, gleiches
 * Motiv-Set. Kein stiller Fallback, keine inhaltliche Aussage über die Firma.
 */

import { slugify } from "./text.js";

/** Stabiler Hash für den Firmen-Offset (identisch zu lib/layout.js). */
function hashCode(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

const q = (post) => `Headline „${post.visual.headline}“, Subline „${post.visual.subline}“, CTA „${post.cta}“`;

/** Die zwölf Vorlagen. Reihenfolge = Enum-Reihenfolge im Schema. */
export const TEMPLATES = [
  // ── Foto-Vorlagen (needsPhoto) ─────────────────────────────────────────
  {
    id: "photo-hero-lowerthird",
    needsPhoto: true,
    fallbackLayout: "photo-full",
    scaffold: (post) =>
      `Ganzflächiges, hochwertiges Foto (das mitgelieferte Referenzbild als Motiv). ` +
      `Unteres Drittel mit weichem Verlaufs-Scrim in der Primärfarbe abgedunkelt. ` +
      `Darauf große Headline und kleine Subline, links unten das Logo. ${q(post)}.`,
  },
  {
    id: "photo-duotone-frame",
    needsPhoto: true,
    fallbackLayout: "photo-frame",
    scaffold: (post) =>
      `Gerahmte Foto-Karte mit abgerundeten Ecken auf ruhiger Markenfläche, ` +
      `das Referenzfoto als Duotone in Primär-/Akzentfarbe eingefärbt. ` +
      `Headline und Subline unter der Karte, dünne Akzentlinie als Trenner. ${q(post)}.`,
  },
  {
    id: "photo-side-panel",
    needsPhoto: true,
    fallbackLayout: "photo-split",
    scaffold: (post) =>
      `Harter vertikaler Split: links das Referenzfoto formatfüllend, rechts eine ` +
      `flächige Textspalte in der Markenfarbe mit Headline, Subline und CTA-Chip. ` +
      `Schmale Akzentnaht an der Kante, Logo klein in der Textspalte. ${q(post)}.`,
  },
  {
    id: "photo-quote-overlay",
    needsPhoto: true,
    fallbackLayout: "photo-full",
    scaffold: (post) =>
      `Formatfüllendes, leicht abgedunkeltes Referenzfoto als Hintergrund. ` +
      `Mittig ein zitierbarer Kernsatz (Headline) in großer, kontraststarker ` +
      `Typografie, darunter dezent die Subline. Logo oben. ${q(post)}.`,
  },
  {
    id: "product-spotlight",
    needsPhoto: true,
    fallbackLayout: "photo-split",
    scaffold: (post) =>
      `Produkt-/Motiv-Spotlight: das Referenzobjekt freigestellt und groß in Szene ` +
      `gesetzt vor einer flächigen Markenfarbe mit weichem Radial-Licht. ` +
      `Headline oben, Subline und CTA-Chip unten, Logo in einer Ecke. ${q(post)}.`,
  },
  {
    id: "editorial-magazine",
    needsPhoto: true,
    fallbackLayout: "photo-frame",
    scaffold: (post) =>
      `Editorial-/Magazin-Anmutung: großzügiges Raster, Referenzfoto oben, ` +
      `darunter eine typografisch gesetzte Headline mit Spaltenlinie, kleine ` +
      `Subline als Vorspann. Viel Weißraum, ruhig und premium. ${q(post)}.`,
  },
  // ── Typografische Vorlagen (kein Foto) ─────────────────────────────────
  {
    id: "type-statement-bold",
    needsPhoto: false,
    fallbackLayout: "type-hero",
    scaffold: (post) =>
      `Rein typografisches Motiv, kein Foto. Sehr große, fette Headline über die ` +
      `ganze Fläche in Markentypografie, letztes Wort in der Akzentfarbe. ` +
      `Subline klein darunter, Logo in einer Ecke. Flächige Markenfarbe. ${q(post)}.`,
  },
  {
    id: "type-big-number",
    needsPhoto: false,
    fallbackLayout: "type-hero",
    scaffold: (post) =>
      `Kennzahl-Motiv: eine belegte Zahl/Jahreszahl aus der Headline überdimensional ` +
      `groß in der Akzentfarbe, daneben/darunter die erklärende Subline. ` +
      `Kein Foto, klare Markenfläche, Logo dezent. ${q(post)}.`,
  },
  {
    id: "type-question-hook",
    needsPhoto: false,
    fallbackLayout: "type-hero",
    scaffold: (post) =>
      `Frage-Hook: die Headline als große, offene Frage gesetzt, mit einem ` +
      `Akzent-Unterstrich oder -Markierung auf dem Schlüsselwort. Subline gibt ` +
      `einen ersten Hinweis. Kein Foto, ruhige Markenfläche, Logo klein. ${q(post)}.`,
  },
  {
    id: "type-list-teaser",
    needsPhoto: false,
    fallbackLayout: "accent-geometric",
    scaffold: (post) =>
      `Teaser mit geometrischen Akzentformen (Kreis/Bogen in Akzentfarbe) in der ` +
      `Ecke, rechtsbündige Typografie mit Headline und Subline als knappe ` +
      `Aufzählung/Teaser. Kein Foto, Logo oben. ${q(post)}.`,
  },
  {
    id: "quote-card",
    needsPhoto: false,
    fallbackLayout: "statement-quote",
    scaffold: (post) =>
      `Zentrierte Zitatkarte: großes Anführungszeichen in der Akzentfarbe, ` +
      `darunter mittig die Headline als Haltung/Kernbotschaft, kleine Subline, ` +
      `Logo zentriert am unteren Rand. Kein Foto. ${q(post)}.`,
  },
  {
    id: "brand-monogram",
    needsPhoto: false,
    fallbackLayout: "logo-monogram",
    scaffold: (post) =>
      `Übergroßes Marken-Monogramm/Logo als grafisches, transparentes Element, ` +
      `das aus dem Bild läuft. Davor links die Headline und Subline, Akzentbalken ` +
      `als Auftakt, Logo klein unten. Kein Foto. ${q(post)}.`,
  },
];

const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));
const PHOTO_TEMPLATES = TEMPLATES.filter((t) => t.needsPhoto).map((t) => t.id);
const TYPE_TEMPLATES = TEMPLATES.filter((t) => !t.needsPhoto).map((t) => t.id);

export const templateMeta = (id) => BY_ID.get(id) ?? null;

/**
 * Setzt visual.template auf allen Posts (mutiert). Erwartet, dass
 * assignLayouts() bereits gelaufen ist (visual.asset_path gesetzt): Posts mit
 * Foto bekommen eine Foto-Vorlage, alle anderen eine typografische. Innerhalb
 * jeder Gruppe wird rotiert (Firmen-Offset) — möglichst verschiedene Vorlagen.
 */
export function assignTemplates(posts, companyName = "") {
  const offset = hashCode(slugify(String(companyName || "")));
  let photoCursor = 0;
  let typeCursor = 0;
  for (const post of posts) {
    const hasPhoto = Boolean(post.visual?.asset_path);
    const pool = hasPhoto ? PHOTO_TEMPLATES : TYPE_TEMPLATES;
    const cursor = hasPhoto ? photoCursor++ : typeCursor++;
    post.visual.template = pool[(cursor + offset) % pool.length];
  }
}
