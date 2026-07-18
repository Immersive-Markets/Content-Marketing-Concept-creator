/**
 * index.js — Orchestrator: crawl → extract → merge in einem Lauf.
 *
 * Aufruf: node index.js https://firma.de
 * Benötigt: ANTHROPIC_API_KEY (oder ein `ant auth login`-Profil)
 */

import { pathToFileURL } from "node:url";
import { crawl } from "./crawl.js";
import { extract } from "./extract.js";
import { merge } from "./merge.js";

export async function run(startUrl) {
  const outDir = await crawl(startUrl);
  await extract(outDir);
  const profileFile = await merge(outDir);
  return profileFile;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const startUrl = process.argv[2];
  if (!startUrl) {
    console.error("Nutzung: node index.js <https://firma.de>");
    process.exit(1);
  }
  run(startUrl)
    .then((file) => console.log(`\n🎉 Fertig: ${file}`))
    .catch((err) => {
      console.error("Pipeline fehlgeschlagen:", err);
      process.exit(1);
    });
}
