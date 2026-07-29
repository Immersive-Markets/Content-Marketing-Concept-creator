/**
 * deploy.js — Kopiert eine fertige Landingpage in den Website-Ordner.
 *
 * output/<slug>/landing/  ->  <WEBSITE_DIR>/public/<slug>/
 *
 * Im Zielordner wird index.web.html (absolute Pfade) zur index.html; die lokale
 * Vorschau-Version mit relativen Pfaden bleibt im output-Ordner zurück. Absolute
 * Pfade sind nötig, damit die Seite auch ohne abschließenden Slash funktioniert
 * (https://domain.de/<slug>) — der Zielordner muss deshalb exakt <slug> heißen.
 *
 * Aufruf:
 *   node deploy.js output/<slug> [--site <pfad-zum-website-repo>] [--force]
 *
 * WEBSITE_DIR kann statt --site in der .env gesetzt werden.
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { WEB_INDEX } from "./landing.js";

/** Woran wir ein Website-Repo erkennen, bevor wir dort public/ anlegen. */
const SITE_MARKERS = ["package.json", "astro.config.mjs", "astro.config.ts", "astro.config.js", ".git"];

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
    ? process.argv[i + 1]
    : null;
}

/** Zählt Dateien rekursiv — nur für die Ausgabe. */
function countFiles(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    n += entry.isDirectory() ? countFiles(path.join(dir, entry.name)) : 1;
  }
  return n;
}

export function deployLanding(outDir, { siteDir, force = false } = {}) {
  const slug = path.basename(path.resolve(outDir));
  const landingDir = path.resolve(outDir, "landing");

  if (!fs.existsSync(path.join(landingDir, "index.html"))) {
    throw new Error(
      `Keine Landingpage gefunden: ${landingDir}/index.html\n` +
      `  Erst das Paket bauen:  npm run package -- ${outDir}`
    );
  }
  // Vor dem Anfassen des Ziels prüfen — ein alter Build darf den bereits
  // veröffentlichten Stand nicht halb überschreiben.
  if (!fs.existsSync(path.join(landingDir, WEB_INDEX))) {
    throw new Error(
      `${WEB_INDEX} fehlt in ${landingDir} (Ordner aus einem älteren Build).\n` +
      `  Landingpage neu erzeugen:  npm run render -- ${outDir}`
    );
  }

  const site = siteDir || process.env.WEBSITE_DIR;
  if (!site) {
    throw new Error(
      `Kein Website-Ordner bekannt.\n` +
      `  Entweder:  node deploy.js ${outDir} --site /pfad/zum/website-repo\n` +
      `  Oder in der .env:  WEBSITE_DIR=/pfad/zum/website-repo`
    );
  }
  const siteRoot = path.resolve(site.replace(/^~(?=\/)/, process.env.HOME || "~"));
  if (!fs.existsSync(siteRoot)) throw new Error(`Website-Ordner existiert nicht: ${siteRoot}`);

  const publicDir = path.join(siteRoot, "public");
  if (!fs.existsSync(publicDir)) {
    // Anlegen ist bequem, aber nur wenn das wirklich ein Repo ist — sonst
    // streuen wir bei einem Tippfehler im Pfad einen public/-Ordner ins Nichts.
    if (!SITE_MARKERS.some((marker) => fs.existsSync(path.join(siteRoot, marker)))) {
      throw new Error(
        `${siteRoot} sieht nicht nach einem Website-Repo aus (kein package.json, astro.config.* oder .git).\n` +
        `  Zeigt --site/WEBSITE_DIR wirklich auf das Wurzelverzeichnis der Website?`
      );
    }
    fs.mkdirSync(publicDir, { recursive: true });
    console.log(`ℹ  public/ in ${siteRoot} neu angelegt.`);
  }

  const target = path.join(publicDir, slug);
  const existed = fs.existsSync(target);
  if (existed && !force) {
    // Ersetzen ist der Normalfall (neuer Build derselben Landingpage) — aber wir
    // sagen vorher, was verschwindet, statt es stillschweigend zu überschreiben.
    console.log(`ℹ  ${path.relative(siteRoot, target)}/ existiert bereits (${countFiles(target)} Dateien) und wird ersetzt.`);
  }
  if (existed) fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(landingDir, target, { recursive: true });

  // Web-Variante (absolute Pfade) wird zur Startseite; die relative Vorschau-
  // Version bleibt nur im output-Ordner.
  fs.rmSync(path.join(target, "index.html"), { force: true });
  fs.renameSync(path.join(target, WEB_INDEX), path.join(target, "index.html"));

  // Die Deploy-Anleitung gehört nicht auf den Webserver.
  fs.rmSync(path.join(target, "README-DEPLOY.txt"), { force: true });

  console.log(`✅ ${countFiles(target)} Dateien kopiert nach  ${target}`);
  console.log(`   Nächster Schritt im Website-Repo:`);
  console.log(`     git add public/${slug} && git commit -m "Landingpage ${slug}" && git push`);
  console.log(`   Danach erreichbar unter:  https://<deine-domain>/${slug}`);

  return target;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2];
  if (!outDir || outDir.startsWith("--")) {
    console.error("Nutzung: node deploy.js output/<firmen-slug> [--site <pfad-zum-website-repo>] [--force]");
    process.exit(1);
  }
  try {
    deployLanding(outDir, { siteDir: arg("site"), force: process.argv.includes("--force") });
  } catch (error) {
    console.error(`Deploy fehlgeschlagen: ${error.message}`);
    process.exit(1);
  }
}
