/**
 * leadmagnet.js — Vollständige Pipeline in einem Lauf:
 * crawl → extract → merge → derive → generate → render.
 *
 * Aufruf: node leadmagnet.js https://firma.de
 * Benötigt: ANTHROPIC_API_KEY (oder ein `ant auth login`-Profil)
 */

import { pathToFileURL } from "node:url";
import { crawl } from "./crawl.js";
import { extract } from "./extract.js";
import { merge } from "./merge.js";
import { runPackagePipeline } from "./pipeline.js";

export async function runLeadmagnet(startUrl) {
  const outDir = await crawl(startUrl);
  await extract(outDir);
  await merge(outDir);
  return runPackagePipeline(outDir, { offline: false });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const startUrl = process.argv[2];
  if (!startUrl) {
    console.error("Nutzung: node leadmagnet.js <https://firma.de>");
    process.exit(1);
  }
  runLeadmagnet(startUrl)
    .then((file) => console.log(`\n🎉 Leadmagnet fertig: ${file}`))
    .catch((error) => {
      console.error("Leadmagnet-Pipeline fehlgeschlagen:", error);
      process.exit(1);
    });
}
