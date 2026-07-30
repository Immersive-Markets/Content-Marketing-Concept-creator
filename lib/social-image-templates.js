/**
 * lib/social-image-templates.js — zwölf Motiv-Briefings für die KI-Bildgenerierung.
 *
 * ROLLENTAUSCH (vorher/nachher, weil der Unterschied den ganzen Pfad erklärt):
 * Bis hierher hat das Bildmodell das GANZE Creative gebaut — Foto, Typografie,
 * Logo, CTA — und der HTML-Renderer war der Notnagel. Das ist die falsche
 * Arbeitsteilung: Bildmodelle setzen Text mit Vertippern, verzerren Logos und
 * treffen Hex-Werte nicht. Jetzt zeichnet HTML das Creative (Typo, Marke, Farbe,
 * Raster — pixelgenau und reproduzierbar), und das Bildmodell liefert nur noch
 * das, was es kann: ein Foto.
 *
 * Deshalb beschreibt eine Vorlage hier auch kein Layout mehr, sondern ein MOTIV:
 * was ist zu sehen, aus welcher Distanz, in welchem Licht. Alles, was mit Text,
 * Logo oder Anordnung zu tun hat, ist bewusst raus — das kommt aus dem HTML
 * darüber.
 *
 * `needsPhoto`     — Vorlage besetzt einen Foto-Slot (nur diese bekommen ein Motiv).
 * `fallbackLayout` — Archetyp aus lib/layout.js, den render.js zeichnet.
 * `motiv`          — der Bildinhalt als Briefing (nur bei needsPhoto).
 *
 * Die Zuordnung (welcher Post welche Vorlage bekommt) ist deterministisch und
 * hängt allein von Foto-Bedarf + Firmenname ab — gleiche Firma, gleiches
 * Motiv-Set. Kein stiller Fallback, keine inhaltliche Aussage über die Firma.
 */

import { slugify } from "./text.js";

/** Stabiler Hash für den Firmen-Offset (identisch zu lib/layout.js). */
function hashCode(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

/** Die zwölf Vorlagen. Reihenfolge = Enum-Reihenfolge im Schema. */
export const TEMPLATES = [
  // ── Foto-Vorlagen (needsPhoto) ─────────────────────────────────────────
  // Jedes Motiv lässt bewusst eine ruhige Zone frei — dort liegt später der
  // Text aus dem HTML. Ohne diese Vorgabe kommt ein formatfüllend "spannendes"
  // Bild zurück, unter dem keine Headline mehr lesbar ist.
  {
    id: "photo-hero-lowerthird",
    needsPhoto: true,
    fallbackLayout: "photo-full",
    motiv:
      "Weite Totale des Arbeitsumfelds, natürliches Licht, ruhige Tiefenschärfe. " +
      "Das Hauptmotiv liegt im oberen Bilddrittel; das untere Drittel bleibt ruhig " +
      "und tonal geschlossen (Boden, Fläche, Unschärfe).",
  },
  {
    id: "photo-duotone-frame",
    needsPhoto: true,
    fallbackLayout: "photo-frame",
    motiv:
      "Mittlere Einstellung auf einen konkreten Arbeitsvorgang, klare Formen, " +
      "wenig Bildrauschen. Kontrastreich und grafisch, weil das Bild später " +
      "einfarbig eingefärbt wird — Zeichnung wichtiger als Farbe.",
  },
  {
    id: "photo-side-panel",
    needsPhoto: true,
    fallbackLayout: "photo-split",
    motiv:
      "Hochformatig gedachtes Motiv, Hauptgegenstand mittig, Rand ruhig. " +
      "Wird oben angeschnitten und trägt darunter eine Textfläche.",
  },
  {
    id: "photo-quote-overlay",
    needsPhoto: true,
    fallbackLayout: "photo-full",
    motiv:
      "Ruhiges, atmosphärisches Umgebungsbild mit gleichmäßiger Tonwertverteilung " +
      "und ohne dominanten Blickfang in der Bildmitte — dort steht später eine Aussage.",
  },
  {
    id: "product-spotlight",
    needsPhoto: true,
    fallbackLayout: "photo-split",
    motiv:
      "Nahaufnahme eines einzelnen Gegenstands aus dem Leistungsbereich, weiches " +
      "gerichtetes Licht, aufgeräumter, tonal einheitlicher Hintergrund.",
  },
  {
    id: "editorial-magazine",
    needsPhoto: true,
    fallbackLayout: "photo-frame",
    motiv:
      "Reportagehafte Aufnahme mit Menschen bei der Arbeit, unposiert, verfügbares " +
      "Licht. Dokumentarisch, nicht Stock-artig; ruhige Randzonen.",
  },
  // ── Typografische Vorlagen (kein Foto, kein Motiv) ─────────────────────
  // Sie belegen keinen Bild-Slot; hier wird nichts generiert.
  { id: "type-statement-bold", needsPhoto: false, fallbackLayout: "type-hero" },
  { id: "type-big-number", needsPhoto: false, fallbackLayout: "type-hero" },
  { id: "type-question-hook", needsPhoto: false, fallbackLayout: "type-hero" },
  { id: "type-list-teaser", needsPhoto: false, fallbackLayout: "accent-geometric" },
  { id: "quote-card", needsPhoto: false, fallbackLayout: "statement-quote" },
  { id: "brand-monogram", needsPhoto: false, fallbackLayout: "logo-monogram" },
];

const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));
const PHOTO_TEMPLATES = TEMPLATES.filter((t) => t.needsPhoto).map((t) => t.id);
const TYPE_TEMPLATES = TEMPLATES.filter((t) => !t.needsPhoto).map((t) => t.id);

export const templateMeta = (id) => BY_ID.get(id) ?? null;

/**
 * Setzt visual.template auf allen Posts (mutiert). Erwartet, dass
 * assignLayouts() bereits gelaufen ist: Posts auf einem Foto-Archetyp bekommen
 * eine Foto-Vorlage, alle anderen eine typografische. Innerhalb jeder Gruppe
 * wird rotiert (Firmen-Offset) — möglichst verschiedene Vorlagen.
 *
 * Maßgeblich ist der ARCHETYP, nicht mehr ein gesetzter asset_path: seit dem
 * Rollentausch kann ein Foto-Slot auch von einem KI-Motiv gefüllt werden, hat
 * also zum Zeitpunkt der Zuordnung noch kein Bild.
 */
export function assignTemplates(posts, companyName = "", brauchtBild = () => false) {
  const offset = hashCode(slugify(String(companyName || "")));
  let photoCursor = 0;
  let typeCursor = 0;
  for (const post of posts) {
    const hasPhoto = brauchtBild(post) || Boolean(post.visual?.asset_path);
    const pool = hasPhoto ? PHOTO_TEMPLATES : TYPE_TEMPLATES;
    const cursor = hasPhoto ? photoCursor++ : typeCursor++;
    post.visual.template = pool[(cursor + offset) % pool.length];
  }
}
