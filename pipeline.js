/**
 * pipeline.js — Downstream-Orchestrator: derive → generate → render.
 * Setzt einen vorhandenen output/<slug>-Ordner mit ci-profile.json voraus.
 *
 * Aufruf: node pipeline.js output/<firmen-slug> [--offline] [--deploy [--site <pfad>]]
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { deriveMarketingInput } from "./derive.js";
import { generateMarketingPackage } from "./generate.js";
import { renderPackage } from "./render.js";
import { deployLanding } from "./deploy.js";
import { collectBriefe } from "./briefe.js";

export async function runPackagePipeline(outDir, { offline = false, deploy = false, siteDir = null } = {}) {
  await deriveMarketingInput(outDir);
  await generateMarketingPackage(outDir, { offline });
  // Offline = deterministischer Testlauf ohne API: auch die Bilder per HTML,
  // und kein Akquise-Brief (der darf nie mit Platzhaltertext entstehen).
  const file = await renderPackage(outDir, offline ? { aiImages: false, offline: true } : {});
  // Kopiert die fertige Landingpage direkt ins Website-Repo; committen/pushen
  // bleibt bewusst ein manueller Schritt. Ein Fehlschlag hier darf den fertigen
  // (teuren) Paket-Lauf nicht entwerten — Hinweis ausgeben, Paket behalten.
  if (deploy) {
    try {
      deployLanding(outDir, { siteDir });
    } catch (error) {
      console.log(`⚠ Deploy übersprungen: ${error.message}`);
      console.log(`  Paket ist fertig — später nachholen:  npm run deploy -- ${outDir}`);
    }
  }
  // Frischen Brief in den Druckstapel legen (offline entsteht keiner).
  if (!offline) collectBriefe(path.dirname(path.resolve(outDir)), { only: outDir });
  berichteDatenluecken(outDir);
  return file;
}

/**
 * Datenlücken GANZ AM ENDE ausgeben.
 *
 * Sie werden bereits beim Crawl erkannt und dort geloggt — nur eben zehn
 * Minuten und mehrere hundert Zeilen vor dem Ergebnis. Beim Echtermann-Lauf
 * stand "⚠ Keine leistungen-Seite gefunden" im Protokoll und ist trotzdem
 * niemandem aufgefallen. Das Letzte, was am Ende auf dem Schirm steht, ist der
 * einzige Ort, der zuverlässig gelesen wird.
 */
function berichteDatenluecken(outDir) {
  const qaFile = path.join(outDir, "qa", "qa-report.json");
  if (!fs.existsSync(qaFile)) return;
  let qa;
  try { qa = JSON.parse(fs.readFileSync(qaFile, "utf8")); } catch { return; }
  const luecken = qa.datenluecken ?? [];
  if (!luecken.length) return;
  console.log(`\n⚠ Datenlücken dieses Laufs (qa-report.status = ${qa.status}):`);
  for (const l of luecken) console.log(`   • ${l}`);
  console.log("   → Das Paket ist nutzbar, aber diese Stellen sind ungeprüft oder dünn.");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2];
  const offline = process.argv.includes("--offline");
  const deploy = process.argv.includes("--deploy");
  const siteIdx = process.argv.indexOf("--site");
  const siteDir = siteIdx !== -1 ? process.argv[siteIdx + 1] : null;
  if (!outDir) {
    console.error("Nutzung: node pipeline.js output/<firmen-slug> [--offline] [--deploy [--site <pfad>]]");
    process.exit(1);
  }
  runPackagePipeline(outDir, { offline, deploy, siteDir })
    .then((file) => console.log(`\n🎉 Marketing-Starter-Kit fertig: ${file}`))
    .catch((error) => {
      console.error("Pipeline fehlgeschlagen:", error.message);
      if (error.validationErrors) console.error(JSON.stringify(error.validationErrors, null, 2));
      process.exit(1);
    });
}
