/**
 * lib/social-image-prompt.js — baut die Bildprompts für die KI-Generierung.
 *
 * Zwei Bausteine, getrennt gehalten (Antwort auf die „Cache"-Frage): der
 * Brand-Block wird EINMAL pro Firma aus dem CI-Profil gebaut und über alle
 * zwölf Prompts wiederverwendet; der Vorlagen-Baustein (scaffold) kommt je Post
 * aus lib/social-image-templates.js. So bleibt die Marke über alle Motive
 * konstant, während die Komposition variiert.
 */

import { asArray } from "./io.js";
import { templateMeta } from "./social-image-templates.js";
import { PLATFORM_LABEL } from "./text.js";

const farbe = (f) => (f?.hex ? `${f.hex}${f.name ? ` (${f.name})` : ""}` : null);

/** Deterministischer Brand-Kontext aus dem CI-Profil — einmal bauen, oft nutzen. */
export function buildBrandBlock(profile) {
  const firma = profile.firma ?? {};
  const vi = profile.visual_identity ?? {};
  const farben = vi.farben ?? {};
  const typo = vi.typografie ?? {};
  const bild = vi.bildsprache ?? {};
  const verbal = profile.verbal_identity ?? {};
  const tone = verbal.tone_of_voice ?? {};

  const akzente = asArray(farben.akzent).map(farbe).filter(Boolean);
  const palette = [
    farbe(farben.primaer) && `Primär ${farbe(farben.primaer)}`,
    farbe(farben.sekundaer) && `Sekundär ${farbe(farben.sekundaer)}`,
    akzente.length && `Akzent ${akzente.join(", ")}`,
    farbe(farben.hintergrund) && `Hintergrund ${farbe(farben.hintergrund)}`,
    farbe(farben.text) && `Text ${farbe(farben.text)}`,
  ].filter(Boolean);

  const lines = [
    `Marke: ${firma.name ?? "Unternehmen"}${firma.branche ? ` — ${firma.branche}` : ""}.`,
    firma.claim_slogan && `Claim: „${firma.claim_slogan}“.`,
    palette.length && `Markenfarben (STRIKT einhalten, exakte Hex-Werte): ${palette.join("; ")}.`,
    (typo.headline_font || typo.body_font) &&
      `Typografie-Anmutung: Headlines wie „${typo.headline_font || "serifenlos, kräftig"}“, Fließtext wie „${typo.body_font || "serifenlos"}“.`,
    bild.stil && `Bildsprache: ${bild.stil}.`,
    bild.farbstimmung && `Farbstimmung: ${bild.farbstimmung}.`,
    asArray(bild.motive).length && `Typische Motive: ${asArray(bild.motive).join(", ")}.`,
    typeof bild.menschen_sichtbar === "boolean" &&
      (bild.menschen_sichtbar ? "Menschen dürfen sichtbar sein (authentisch, nicht Stock-artig)." : "Zurückhaltend mit Personenabbildungen."),
    vi.layout_charakter && `Layout-Charakter: ${vi.layout_charakter}.`,
    asArray(tone.attribute).length && `Tonalität: ${asArray(tone.attribute).join(", ")}.`,
    asArray(verbal.werte).length && `Werte: ${asArray(verbal.werte).slice(0, 5).join(", ")}.`,
  ].filter(Boolean);

  return lines.join("\n");
}

/**
 * Vollständiger Prompt für ein Post-Motiv: Brand-Block + Vorlagen-Komposition +
 * harte Regeln. `hasReference` sagt, ob ein echtes Kundenfoto als Referenz
 * mitgeschickt wird (nur dann darf die Vorlage sich darauf beziehen).
 */
export function buildPostPrompt(brandBlock, post, { hasReference = false } = {}) {
  const tpl = templateMeta(post.visual.template);
  const composition = tpl ? tpl.scaffold(post) : `Klares Social-Media-Motiv. Headline „${post.visual.headline}“.`;
  const platform = PLATFORM_LABEL[post.platform] || post.platform;

  const referenceNote = hasReference
    ? "Nutze das mitgelieferte Kundenfoto als zentrales Motiv — Bildausschnitt/Farbgebung anpassen, aber Inhalt erhalten. Das ebenfalls mitgelieferte Logo unverändert und unverzerrt einsetzen."
    : "Es wird nur das Logo als Referenz mitgeliefert — setze es unverändert und unverzerrt ein, ohne erfundenes Foto.";

  return [
    `Erzeuge ein hochwertiges, professionelles Social-Media-Beitragsbild (${platform}), quadratisch 1:1, druckscharf.`,
    "",
    "MARKE:",
    brandBlock,
    "",
    "KOMPOSITION:",
    composition,
    "",
    "REFERENZEN:",
    referenceNote,
    "",
    "HARTE REGELN:",
    `- Nur diese Texte im Bild, exakt und fehlerfrei gesetzt: Headline „${post.visual.headline}“` +
      `${post.visual.subline ? `, Subline „${post.visual.subline}“` : ""}${post.cta ? `, CTA „${post.cta}“` : ""}. Keine weiteren, erfundenen Texte.`,
    "- Ausschließlich die genannten Markenfarben verwenden (exakte Hex-Werte).",
    "- Logo niemals verändern, einfärben, verzerren oder nachbauen; nur das gelieferte Logo verwenden.",
    "- Keine fremden Markenlogos, keine Wasserzeichen, keine Stockfoto-Anmutung, keine Platzhalter.",
    "- Premium-Qualität: sauberes Raster, großzügiger Weißraum, klare Hierarchie.",
  ].join("\n");
}
