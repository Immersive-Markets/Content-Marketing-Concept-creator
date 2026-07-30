/**
 * lib/social-image-prompt.js — baut die Bildprompts für die KI-Bildgenerierung.
 *
 * Seit dem Rollentausch (siehe lib/social-image-templates.js) entsteht hier KEIN
 * fertiges Creative mehr, sondern nur noch ein FOTO. Typografie, Logo, Farben
 * und Raster zeichnet der HTML-Renderer darüber — zuverlässig und in exakten
 * Markenfarben. Entsprechend sind aus diesem Prompt alle Anweisungen zu Text,
 * Logo und Anordnung verschwunden; stattdessen steht dort das Gegenteil: dass
 * nichts davon im Bild auftauchen darf.
 *
 * Zwei Bausteine, getrennt gehalten: der Motiv-Block wird EINMAL pro Firma aus
 * dem CI-Profil gebaut und über alle Bilder wiederverwendet; das Motiv-Briefing
 * kommt je Post aus lib/social-image-templates.js.
 */

import { asArray } from "./io.js";
import { templateMeta } from "./social-image-templates.js";

const farbe = (f) => (f?.hex ? `${f.hex}${f.name ? ` (${f.name})` : ""}` : null);

/**
 * Deterministischer Bildkontext aus dem CI-Profil — einmal bauen, oft nutzen.
 *
 * Bewusst nur die bildrelevanten Angaben: Branche, Bildsprache, Farbstimmung.
 * Claim, Typografie und Tonalität sind raus — sie betrafen die Textebene, die
 * das Bildmodell gar nicht mehr setzt, und haben den Prompt nur verwässert.
 */
export function buildBrandBlock(profile) {
  const firma = profile.firma ?? {};
  const vi = profile.visual_identity ?? {};
  const farben = vi.farben ?? {};
  const bild = vi.bildsprache ?? {};

  const palette = [
    farbe(farben.primaer) && `Primär ${farbe(farben.primaer)}`,
    farbe(farben.sekundaer) && `Sekundär ${farbe(farben.sekundaer)}`,
  ].filter(Boolean);

  const lines = [
    `Unternehmen: ${firma.name ?? "Unternehmen"}${firma.branche ? ` — ${firma.branche}` : ""}.`,
    asArray(profile.produkte).length &&
      `Leistungsbereich: ${asArray(profile.produkte).slice(0, 3).map((p) => p.name).filter(Boolean).join(", ")}.`,
    bild.stil && `Bildsprache: ${bild.stil}.`,
    bild.farbstimmung && `Farbstimmung: ${bild.farbstimmung}.`,
    asArray(bild.motive).length && `Typische Motive: ${asArray(bild.motive).join(", ")}.`,
    typeof bild.menschen_sichtbar === "boolean" &&
      (bild.menschen_sichtbar
        ? "Menschen dürfen sichtbar sein (authentisch, nicht Stock-artig)."
        : "Zurückhaltend mit Personenabbildungen."),
    // Farben sind hier eine STIMMUNG, keine Vorgabe: exakte Hex-Werte trifft
    // das Bildmodell ohnehin nicht, und flächige Markenfarbe legt später das
    // HTML darüber. Als Farbklima helfen sie trotzdem.
    palette.length && `Farbklima des Unternehmens (als Stimmung, nicht als Farbfläche): ${palette.join("; ")}.`,
  ].filter(Boolean);

  return lines.join("\n");
}

/**
 * Motiv-Prompt für einen Foto-Slot.
 *
 * `hasReference` sagt, ob ein echtes Kundenfoto als Referenz mitgeschickt wird.
 * Ist eines da, wird generiert, um es zu ERGÄNZEN (gleiche Anmutung), nicht um
 * es zu ersetzen — die Motivwelt der Firma soll zusammenbleiben.
 */
export function buildPostPrompt(brandBlock, post, { hasReference = false } = {}) {
  const tpl = templateMeta(post.visual.template);
  const motiv = tpl?.motiv ?? "Ruhiges, authentisches Umgebungsbild aus dem Arbeitsalltag des Unternehmens.";

  // Das Thema des Posts als BILDINHALT, nicht als Text. Ohne diesen Hinweis
  // schreibt das Modell die Headline ins Bild — der häufigste Fehler des alten
  // Pfads, und in einem Kundenstück fällt jeder Vertipper sofort auf.
  const thema = [post.visual?.headline, post.visual?.subline].filter(Boolean).join(" — ");

  const referenzNote = hasReference
    ? "Ein echtes Foto des Unternehmens liegt als Referenz bei: übernimm Anmutung, Licht und Umgebung, erzeuge aber ein eigenständiges Motiv."
    : "Keine Bildreferenz vorhanden — halte dich an Branche und Bildsprache oben.";

  return [
    "Erzeuge ein FOTOGRAFISCHES MOTIV, quadratisch 1:1, hohe Auflösung, realistisch.",
    "Das Ergebnis ist ein reines Hintergrundfoto. Beschriftung, Marke und Layout werden anschließend separat darübergelegt.",
    "",
    "UNTERNEHMEN:",
    brandBlock,
    "",
    "MOTIV:",
    motiv,
    thema ? `Thematischer Bezug (NUR als Bildinhalt umsetzen, NICHT als Schrift): ${thema}.` : null,
    "",
    "REFERENZ:",
    referenzNote,
    "",
    "HARTE REGELN:",
    "- ABSOLUT KEIN Text, keine Buchstaben, keine Zahlen, keine Schriftzeichen im Bild.",
    "- Kein Logo, keine Wortmarke, keine Beschilderung, kein Wasserzeichen.",
    "- Keine Collage, keine Rahmen, keine grafischen Elemente, keine UI-Elemente.",
    "- Keine fremden Markenzeichen und keine erkennbaren Firmennamen auf Objekten.",
    "- Fotorealistisch, natürliches Licht, keine Illustration und keine 3D-Render-Anmutung.",
    "- Ruhige Zonen erhalten, damit Text darüber lesbar bleibt.",
  ]
    .filter((line) => line !== null)
    .join("\n");
}
