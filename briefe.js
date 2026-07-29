/**
 * briefe.js — Sammelt alle fertigen Akquise-Briefe als druckfertigen Stapel.
 *
 * output/<slug>/brief/brief-<slug>.pdf  ->  output/Briefe zum Drucken/
 *
 * Nur die PDFs; HTML, Vorschaubilder und Nachfass-Texte bleiben im jeweiligen
 * Kundenordner. Der Sammelordner wird bei jedem Lauf neu aufgebaut, ist also
 * immer ein exaktes Abbild der vorhandenen Briefe.
 *
 * Aufruf:
 *   node briefe.js                  # alle Ordner unter output/
 *   node briefe.js output/firma-de  # nur diesen einen Ordner nachtragen
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readJson, ensureDir, emptyDir, writeText } from "./lib/io.js";

export const PRINT_DIR_NAME = "Briefe zum Drucken";

/** Liest die Kopfdaten eines Briefs für die Übersicht (fehlertolerant). */
function briefInfo(outDir, slug) {
  const meta = readJson(path.join(outDir, "brief", "brief.json"), null);
  if (!meta) return { slug, firma: slug, empfaenger: "—", gueltig_bis: "—" };
  return {
    slug,
    firma: meta.anschrift?.firma || slug,
    empfaenger: meta.empfaenger?.name || "Damen und Herren",
    gueltig_bis: meta.meta?.gueltig_bis_de || "—",
  };
}

/**
 * Baut output/Briefe zum Drucken/ neu auf.
 * `only` = einzelner Kundenordner, der nachgetragen wird (statt Neuaufbau).
 */
export function collectBriefe(outputRoot = "output", { only = null } = {}) {
  const root = path.resolve(outputRoot);
  if (!fs.existsSync(root)) throw new Error(`Kein output-Verzeichnis: ${root}`);
  const printDir = path.join(root, PRINT_DIR_NAME);

  const slugs = only
    ? [path.basename(path.resolve(only))]
    : fs.readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name !== PRINT_DIR_NAME)
        .map((entry) => entry.name)
        .sort();

  // Einzelnachtrag ergänzt, ein voller Lauf baut neu — sonst bleiben Briefe
  // gelöschter Kundenordner ewig im Druckstapel liegen.
  if (only) ensureDir(printDir); else emptyDir(printDir);

  const collected = [];
  const ohneBrief = [];
  for (const slug of slugs) {
    const source = path.join(root, slug, "brief", `brief-${slug}.pdf`);
    if (!fs.existsSync(source)) { ohneBrief.push(slug); continue; }
    fs.copyFileSync(source, path.join(printDir, `brief-${slug}.pdf`));
    collected.push(briefInfo(path.join(root, slug), slug));
  }

  // Übersicht immer aus dem tatsächlichen Ordnerinhalt schreiben — beim
  // Einzelnachtrag liegen dort auch die Briefe der vorherigen Läufe.
  const imStapel = fs.readdirSync(printDir)
    .filter((name) => /^brief-.+\.pdf$/.test(name))
    .sort()
    .map((name) => briefInfo(path.join(root, name.replace(/^brief-|\.pdf$/g, "")), name.replace(/^brief-|\.pdf$/g, "")));
  const heute = new Date().toLocaleDateString("de-DE");
  writeText(path.join(printDir, "_uebersicht.txt"),
    `Druckstapel Akquise-Briefe — Stand ${heute}\n` +
    `${"=".repeat(60)}\n\n` +
    (imStapel.length
      ? imStapel.map((b) =>
          `brief-${b.slug}.pdf\n` +
          `   an:          ${b.empfaenger}, ${b.firma}\n` +
          `   Link gültig: ${b.gueltig_bis}\n`).join("\n")
      : "(keine Briefe gefunden)\n") +
    `\n${imStapel.length} Brief(e). Je 4 Seiten A4, einseitig drucken.\n` +
    `WICHTIG: Erst die zugehörige Landingpage deployen (npm run deploy), dann drucken —\n` +
    `der QR-Code/Link im Brief läuft sonst ins Leere.\n`);

  console.log(`✅ ${collected.length} Brief(e) übernommen — Druckstapel: ${printDir} (${imStapel.length} gesamt)`);
  for (const b of collected) console.log(`   · ${b.firma} — ${b.empfaenger} (gültig bis ${b.gueltig_bis})`);
  if (ohneBrief.length) console.log(`   ℹ ohne Brief-PDF: ${ohneBrief.join(", ")}`);

  return { dir: printDir, briefe: collected };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2];
  try {
    // Ein Argument wird als einzelner Kundenordner verstanden (output/<slug>).
    if (arg) collectBriefe(path.dirname(path.resolve(arg)), { only: arg });
    else collectBriefe("output");
  } catch (error) {
    console.error(`Sammeln fehlgeschlagen: ${error.message}`);
    process.exit(1);
  }
}
