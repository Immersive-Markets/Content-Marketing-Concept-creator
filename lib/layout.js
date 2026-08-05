/**
 * lib/layout.js — deterministische Vergabe von Layout, Colorway und Bild für
 * die zwölf Social-Motive (HTML-Fallback-Pfad; KI-Vorlagen: social-image-templates.js).
 *
 * Das Modell liefert nur `visual.betonung` (inhaltlicher Schwerpunkt) und einen
 * optionalen Bildvorschlag. Welcher Archetyp und welche Farbwelt daraus werden,
 * entscheidet dieses Modul — deterministisch, damit Vielfalt garantiert ist
 * statt erhofft.
 *
 * Das ist ausdrücklich KEIN stiller Fallback: es läuft auf dem Happy Path
 * identisch und wird nie durch einen Fehler ausgelöst. Ein Layout behauptet
 * nichts über die Firma; die Fakten/Annahmen-Trennung bleibt unberührt.
 * KI-Fehler brechen weiterhin in generate.js hart ab.
 *
 * Rein: kein HTML, kein Theme. Welche Colorways ein Archetyp verträgt, ist
 * statisch; die Kontrastauflösung passiert in render.js.
 */

import fs from "node:fs";
import path from "node:path";
import { asArray } from "./io.js";
import { slugify } from "./text.js";

/** Die sieben Archetypen. `needsImage` entscheidet über den Bild-Slot. */
export const LAYOUTS = [
  { id: "photo-full", needsImage: true, colorways: ["dunkel", "akzent"] },
  { id: "photo-split", needsImage: true, colorways: ["dunkel", "hell", "akzent"] },
  { id: "photo-frame", needsImage: true, colorways: ["hell", "dunkel"] },
  { id: "type-hero", needsImage: false, colorways: ["dunkel", "akzent", "hell"] },
  { id: "statement-quote", needsImage: false, colorways: ["hell", "dunkel", "akzent"] },
  { id: "accent-geometric", needsImage: false, colorways: ["akzent", "dunkel", "hell"] },
  { id: "logo-monogram", needsImage: false, colorways: ["dunkel", "hell"] },
];

const BY_ID = new Map(LAYOUTS.map((l) => [l.id, l]));
const IMAGE_LAYOUTS = LAYOUTS.filter((l) => l.needsImage).map((l) => l.id);
const TYPE_LAYOUTS = LAYOUTS.filter((l) => !l.needsImage).map((l) => l.id);

/**
 * Deckel für Bild-Slots: acht von zwölf Posts. Es gibt sechs Foto-Vorlagen in
 * lib/social-image-templates.js, zwei davon kommen also doppelt vor — die
 * Zuteilung unten rotiert per Modulo und verkraftet das. Bewusste Entscheidung:
 * bei Echtermann trug am Ende genau EIN Post ein echtes Firmenfoto, obwohl
 * reichlich Material vorhanden war. Vier typografische Slots bleiben, damit der
 * Feed nicht zum Produktprospekt wird.
 *
 * Bis zum Rollentausch war dieser Deckel zusätzlich durch die Poolgröße
 * begrenzt — eine Firma mit vier verwertbaren Bildern bekam vier Fotomotive und
 * acht typografische. Jetzt darf die Differenz aus KI-Motiven kommen
 * (`kiSlots`), weil das Bildmodell nur noch das Foto liefert und nicht mehr das
 * ganze Creative. Ohne Key bleibt `kiSlots` 0 und es gilt exakt das alte
 * Verhalten.
 */
const MAX_IMAGE_SLOTS = 8;

export const layoutMeta = (id) => BY_ID.get(id) ?? null;

/** Stabiler Hash für den Firmen-Offset (kein Zufall — gleiche Firma, gleiches Kit). */
function hashCode(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

/**
 * Marken-Marker in Dateiname, Pfad oder alt_text.
 *
 * Bewusst eng gefasst, gegen alle Bestandsprofile gemessen:
 * - `logo` nur als eigenes Pfad-/Namenssegment — sonst schlägt jedes
 *   "…-logistik-…" an.
 * - `partner` nur am Wortanfang und nicht in "Partnerschaft" — sonst fliegt
 *   jedes Bild mit "Ansprechpartner" im alt_text raus (real vorgekommen).
 * - KEIN `kunde`: "Neue Kunden gewinnen" ist eine völlig normale Bildunterschrift
 *   und hätte bei einer Marketingagentur die Hälfte des Pools gelöscht.
 * Was diese Regex nicht erwischt, fängt der Vision-Katalog in generate.js.
 */
const MARKEN_RE = /(?:^|[/_\-. ])logos?(?:[/_\-. ]|$)|referen[zc]|(?<![a-zäöüß])partner(?!schaft)|award|zertifikat|siegel/i;

/**
 * Mindestfläche und Proportionsfenster.
 *
 * Das Fenster ist bewusst weit: Website-Header liegen regelmäßig bei 1920×743
 * (2,58) oder 21:9 (2,33) — das sind die BESTEN Motive einer Firma, und ein
 * enges Fenster (2,2) hätte BROSA von 15 nutzbaren Bildern auf 3 gebracht.
 * Für ein 1080er-Quadrat ist so ein Bild per object-fit:cover problemlos
 * beschneidbar. Erst jenseits von ~3,2 bleibt nach dem Zuschnitt nichts mehr
 * vom Motiv übrig (echte Panoramen, Trennstreifen).
 */
/**
 * 0,2 MP statt 0,25: die Schwelle hat bei Echtermann drei echte Firmenfotos
 * mit 600×400 = 0,24 MP verworfen — 4 % zu wenig, darunter das Teamfoto und
 * das Firmengebäude von 1933. Die Hauptursache war zwar die srcset-Auswahl im
 * Crawl (das Original hat 1200×800), aber nicht jede Website hält eine größere
 * Variante vor. Die Regel `max(b,h) < 600` bleibt scharf und hält 400×400 und
 * 256×256 weiterhin draußen.
 */
const MIN_FLAECHE = 0.2e6;
const AR_MIN = 0.4;
const AR_MAX = 3.2;

/**
 * Tokens des eigenen Firmennamens und der eigenen Domain — die werden vor dem
 * Marken-Match entfernt. Ohne das schließt eine „Müller & Partner GmbH“ ihren
 * halben eigenen Bildbestand aus, nur weil der Dateiname den Firmennamen trägt.
 */
function eigeneTokens(profile) {
  const quellen = [profile.firma?.name, profile.meta?.quelle_url].filter(Boolean);
  const tokens = new Set();
  for (const q of quellen) {
    for (const t of String(q).toLowerCase().split(/[^a-zäöüß0-9]+/)) {
      if (t.length >= 3) tokens.add(t);
    }
  }
  return [...tokens];
}

/**
 * Verwendbare Bilder in Crawl-Reihenfolge (bereits größensortiert, derive.js).
 *
 * Größe allein reicht als Filter nicht: die Partnerlogos auf einer
 * Referenzenseite kommen als saubere 750x500-PNGs und landeten damit
 * ungebremst als Motiv unter einer eigenen Headline — ein Post mit der Marke
 * eines Dritten ist nicht „needs_review", er ist unbrauchbar.
 *
 * Gibt `{ pool, ausgeschlossen }` zurück; die Gründe wandern in den QA-Report,
 * damit ein leerer Pool erklärbar bleibt.
 */
export function imagePool(profile, outDir) {
  const seen = new Set();
  const pool = [];
  const ausgeschlossen = [];
  const tokens = eigeneTokens(profile);
  const raus = (pfad, grund) => ausgeschlossen.push({ pfad, grund });

  for (const raw of asArray(profile.assets?.bilder)) {
    const bild = typeof raw === "string" ? { pfad: raw } : raw;
    const pfad = bild?.pfad;
    if (!pfad || seen.has(pfad)) continue;
    seen.add(pfad);

    const file = path.resolve(outDir, pfad);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      raus(pfad, "Datei fehlt");
      continue;
    }

    // SVG sind Logos und Icons, keine Motive.
    if (pfad.toLowerCase().endsWith(".svg")) {
      raus(pfad, "SVG (Grafik, kein Motiv)");
      continue;
    }

    // Marken-Marker in URL, Pfad oder alt_text — ohne die eigenen Namenstokens.
    let text = `${bild.alt_text ?? ""} ${bild.quelle_url ?? ""} ${pfad}`.toLowerCase();
    for (const t of tokens) text = text.split(t).join(" ");
    const treffer = text.match(MARKEN_RE);
    if (treffer) {
      raus(pfad, `Marken-Marker "${treffer[0].trim()}" in Pfad/alt_text`);
      continue;
    }

    const breite = Number(bild.breite) || 0;
    const hoehe = Number(bild.hoehe) || 0;
    // Maße nur prüfen, wenn bekannt — Legacy-Crawls liefern sie als null.
    if (breite > 0 && hoehe > 0) {
      if (Math.max(breite, hoehe) < 600) {
        raus(pfad, `zu klein (${breite}×${hoehe})`);
        continue;
      }
      if (breite * hoehe < MIN_FLAECHE) {
        raus(pfad, `Fläche unter 0,25 MP (${breite}×${hoehe})`);
        continue;
      }
      const ar = breite / hoehe;
      if (ar < AR_MIN || ar > AR_MAX) {
        raus(pfad, `Proportion ${ar.toFixed(2)} außerhalb ${AR_MIN}–${AR_MAX}`);
        continue;
      }
    }

    pool.push(pfad);
  }
  return { pool, ausgeschlossen };
}

/**
 * Alle legalen (layout, colorway)-Paare einer Gruppe, breitenzuerst: erst jedes
 * Layout einmal, dann jedes Layout mit dem zweiten Colorway usw. Die ersten n
 * Paare sind damit immer maximal layout-divers UND paarweise eindeutig.
 * `offset` rotiert Layout- und Colorway-Reihenfolge je Firma.
 */
function comboRounds(layoutIds, offset) {
  const rotated = layoutIds.map((_, i) => layoutIds[(i + offset) % layoutIds.length]);
  const runden = Math.max(...rotated.map((id) => BY_ID.get(id).colorways.length));
  const combos = [];
  for (let runde = 0; runde < runden; runde++) {
    for (const id of rotated) {
      const { colorways } = BY_ID.get(id);
      if (runde >= colorways.length) continue;
      combos.push({ layout: id, colorway: colorways[(runde + offset) % colorways.length] });
    }
  }
  return combos;
}

/** Wie viele verschiedene Archetypen bei dieser Bildlage herauskommen müssen. */
export function expectedLayoutCount(poolSize, postCount = 12, kiSlots = 0) {
  const slots = Math.min(poolSize + kiSlots, MAX_IMAGE_SLOTS, postCount);
  return Math.min(slots, IMAGE_LAYOUTS.length) + Math.min(postCount - slots, TYPE_LAYOUTS.length);
}

/**
 * Setzt visual.layout, visual.colorway und visual.asset_path auf allen Posts
 * (mutiert). Gibt eine kleine Bilanz für den QA-Report zurück.
 */
export function assignLayouts(posts, profile, outDir, companyName = "", katalog = [], { kiSlots = 0 } = {}) {
  const roh = imagePool(profile, outDir);
  const ausgeschlossen = [...roh.ausgeschlossen];

  // Der Vision-Katalog ist die letzte Instanz: er sieht, was Dateiname und
  // Maße nicht verraten (Screenshots, Diagramme, unbekannte Fremdmarken).
  // Sein Nein gilt auch dann, wenn das Textmodell das Bild trotzdem gewählt hat.
  const verworfen = new Map();
  for (const eintrag of asArray(katalog)) {
    if (eintrag?.pfad && eintrag.brauchbar === false) {
      verworfen.set(eintrag.pfad, eintrag.motiv || "vom Bild-Katalog als Motiv verworfen");
    }
  }
  const pool = roh.pool.filter((pfad) => {
    if (!verworfen.has(pfad)) return true;
    ausgeschlossen.push({ pfad, grund: `Bild-Katalog: ${verworfen.get(pfad)}` });
    return false;
  });
  const poolSet = new Set(pool);
  const offset = hashCode(slugify(String(companyName || "")));

  // Bild-Affinität: ein Modell-Pick wiegt schwerer als die bloße Betonung.
  const rangfolge = posts
    .map((post, index) => ({
      index,
      score:
        (post.visual?.asset_path && poolSet.has(post.visual.asset_path) ? 2 : 0) +
        (post.visual?.betonung === "bild" ? 1 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index);

  // Deckel bei sechs (= Zahl der Foto-Vorlagen): lässt bei zwölf Posts sechs
  // typografische Slots, damit auch eine fotoreiche Firma die Vorlagen-Vielfalt
  // aus beiden Gruppen bekommt. `kiSlots` erlaubt Foto-Archetypen über den Pool
  // hinaus — diese Posts behalten asset_path null und bekommen ihr Motiv erst
  // beim Rendern.
  const imageSlots = Math.min(pool.length + kiSlots, MAX_IMAGE_SLOTS, posts.length);
  const bildIndizes = new Set(rangfolge.slice(0, imageSlots).map((r) => r.index));

  // Bildwahl in zwei Durchgängen: inhaltlich begründete Modell-Picks zuerst,
  // damit sie nicht von der Rotation weggeschnappt werden. Kein Bild doppelt.
  //
  // Ein Pick zählt nur dann als begründet, wenn das Modell auch sagen konnte,
  // WARUM (bild_begruendung aus dem Vision-Katalog). Ohne Begründung ist es ein
  // Griff ins Regal, den die Rotation genauso gut hinbekommt — und der
  // QA-Report soll den Unterschied zeigen können.
  const belegt = new Set();
  const bildFuer = new Map();
  const begruendet = new Set();
  for (const index of bildIndizes) {
    const pick = posts[index].visual?.asset_path;
    if (pick && poolSet.has(pick) && !belegt.has(pick)) {
      belegt.add(pick);
      bildFuer.set(index, pick);
      if (String(posts[index].visual?.bild_begruendung ?? "").trim()) begruendet.add(index);
    }
  }
  let cursor = 0;
  let rotiert = 0;
  for (const index of [...bildIndizes].sort((a, b) => a - b)) {
    if (bildFuer.has(index)) continue;
    while (cursor < pool.length && belegt.has(pool[cursor])) cursor++;
    const bild = pool[cursor];
    if (!bild) break; // Pool erschöpft → Post fällt unten auf typografisch zurück.
    belegt.add(bild);
    bildFuer.set(index, bild);
    // Aus der Rotation vergeben: eine etwaige Begründung bezog sich auf ein
    // anderes Bild und wäre hier eine Lüge.
    if (posts[index].visual) posts[index].visual.bild_begruendung = "";
    rotiert++;
  }

  const bildCombos = comboRounds(IMAGE_LAYOUTS, offset);
  const typeCombos = comboRounds(TYPE_LAYOUTS, offset);
  let bildCursor = 0;
  let typeCursor = 0;

  for (const [index, post] of posts.entries()) {
    const bild = bildFuer.get(index);
    // Maßgeblich ist der SLOT, nicht das gefundene Bild: ein Foto-Slot ohne
    // Pool-Bild ist der KI-Fall und bekommt trotzdem einen Foto-Archetyp.
    const combo = bildIndizes.has(index)
      ? bildCombos[bildCursor++ % bildCombos.length]
      : typeCombos[typeCursor++ % typeCombos.length];
    post.visual.layout = combo.layout;
    post.visual.colorway = combo.colorway;
    post.visual.asset_path = bild ?? null;
    if (!bild && post.visual) post.visual.bild_begruendung = "";
  }

  return {
    poolSize: pool.length,
    imageSlots: bildFuer.size,
    // Foto-Archetypen, für die der Pool kein Bild hergab — sie brauchen beim
    // Rendern ein KI-Motiv, sonst bleibt die Fotofläche leer.
    kiMotive: bildIndizes.size - bildFuer.size,
    rotated: rotiert,
    begruendet: begruendet.size,
    pool,
    ausgeschlossen,
  };
}
