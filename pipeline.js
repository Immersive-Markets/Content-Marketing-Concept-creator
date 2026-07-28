/**
 * pipeline.js — Downstream-Orchestrator: derive → generate → render.
 * Setzt einen vorhandenen output/<slug>-Ordner mit ci-profile.json voraus.
 *
 * Aufruf: node pipeline.js output/<firmen-slug> [--offline]
 */

import { pathToFileURL } from "node:url";
import { deriveMarketingInput } from "./derive.js";
import { generateMarketingPackage } from "./generate.js";
import { renderPackage } from "./render.js";

export async function runPackagePipeline(outDir, { offline = false } = {}) {
  deriveMarketingInput(outDir);
  await generateMarketingPackage(outDir, { offline });
  // Offline = deterministischer Testlauf ohne API: auch die Bilder per HTML.
  return renderPackage(outDir, offline ? { aiImages: false } : {});
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2];
  const offline = process.argv.includes("--offline");
  if (!outDir) {
    console.error("Nutzung: node pipeline.js output/<firmen-slug> [--offline]");
    process.exit(1);
  }
  runPackagePipeline(outDir, { offline })
    .then((file) => console.log(`\n🎉 Marketing-Starter-Kit fertig: ${file}`))
    .catch((error) => {
      console.error("Pipeline fehlgeschlagen:", error.message);
      if (error.validationErrors) console.error(JSON.stringify(error.validationErrors, null, 2));
      process.exit(1);
    });
}
