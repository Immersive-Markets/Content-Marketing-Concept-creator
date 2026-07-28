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
 * Deckel für Bild-Slots. Auf sechs gehoben, damit alle sechs Foto-Vorlagen aus
 * lib/social-image-templates.js bedient werden können; die übrigen Posts fallen
 * auf typografische Vorlagen. In assignLayouts() zusätzlich durch Poolgröße und
 * Post-Anzahl gedeckelt.
 */
const MAX_IMAGE_SLOTS = 6;

export const layoutMeta = (id) => BY_ID.get(id) ?? null;

/** Stabiler Hash für den Firmen-Offset (kein Zufall — gleiche Firma, gleiches Kit). */
function hashCode(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

/**
 * Verwendbare Bilder in Crawl-Reihenfolge (bereits größensortiert, derive.js).
 * Fehlende Dateien fliegen raus; nach Größe wird NUR gefiltert, wenn die Maße
 * bekannt sind — Legacy-Crawls liefern sie als null.
 */
export function imagePool(profile, outDir) {
  const seen = new Set();
  const pool = [];
  for (const raw of asArray(profile.assets?.bilder)) {
    const bild = typeof raw === "string" ? { pfad: raw } : raw;
    const pfad = bild?.pfad;
    if (!pfad || seen.has(pfad)) continue;
    seen.add(pfad);

    const file = path.resolve(outDir, pfad);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;

    const groesste = Math.max(Number(bild.breite) || 0, Number(bild.hoehe) || 0);
    if (groesste > 0 && groesste < 600) continue; // Icons, Tracking-Pixel
    pool.push(pfad);
  }
  return pool;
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

/** Wie viele verschiedene Archetypen bei dieser Poolgröße herauskommen müssen. */
export function expectedLayoutCount(poolSize, postCount = 12) {
  const slots = Math.min(poolSize, MAX_IMAGE_SLOTS, postCount);
  return Math.min(slots, IMAGE_LAYOUTS.length) + Math.min(postCount - slots, TYPE_LAYOUTS.length);
}

/**
 * Setzt visual.layout, visual.colorway und visual.asset_path auf allen Posts
 * (mutiert). Gibt eine kleine Bilanz für den QA-Report zurück.
 */
export function assignLayouts(posts, profile, outDir, companyName = "") {
  const pool = imagePool(profile, outDir);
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
  // aus beiden Gruppen bekommt.
  const imageSlots = Math.min(pool.length, MAX_IMAGE_SLOTS, posts.length);
  const bildIndizes = new Set(rangfolge.slice(0, imageSlots).map((r) => r.index));

  // Bildwahl in zwei Durchgängen: inhaltlich begründete Modell-Picks zuerst,
  // damit sie nicht von der Rotation weggeschnappt werden. Kein Bild doppelt.
  const belegt = new Set();
  const bildFuer = new Map();
  for (const index of bildIndizes) {
    const pick = posts[index].visual?.asset_path;
    if (pick && poolSet.has(pick) && !belegt.has(pick)) {
      belegt.add(pick);
      bildFuer.set(index, pick);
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
    rotiert++;
  }

  const bildCombos = comboRounds(IMAGE_LAYOUTS, offset);
  const typeCombos = comboRounds(TYPE_LAYOUTS, offset);
  let bildCursor = 0;
  let typeCursor = 0;

  for (const [index, post] of posts.entries()) {
    const bild = bildFuer.get(index);
    const combo = bild
      ? bildCombos[bildCursor++ % bildCombos.length]
      : typeCombos[typeCursor++ % typeCombos.length];
    post.visual.layout = combo.layout;
    post.visual.colorway = combo.colorway;
    post.visual.asset_path = bild ?? null;
  }

  return { poolSize: pool.length, imageSlots: bildFuer.size, rotated: rotiert };
}
