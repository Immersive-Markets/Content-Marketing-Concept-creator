/**
 * tools/backfill-logos.mjs — Einmal-Migration für Bestandsordner.
 *
 * Vor M1 speicherte crawl.js Logos nur als Pfad-Strings; das Mapping URL→Datei
 * fehlte, weshalb derive.js `assets.logo[0]` nahm (oft ein Header-Icon).
 *
 * Rekonstruierbar ist das Mapping trotzdem: crawl.js benennt die Downloads
 * `logo-${i+1}` nach dem Index in `logoUrls`, und genau diese Liste steht in
 * raw-signals.json unter `asset_urls.logoCandidates`. Fehlgeschlagene Downloads
 * verschieben den Index nicht — sie hinterlassen nur eine Lücke.
 *
 * Maße werden lokal aus den Dateien gelesen (lib/image-size.js) — kein
 * Re-Crawl, keine Netzwerk- und keine LLM-Kosten.
 *
 * Aufruf: node tools/backfill-logos.mjs [output]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { masseAusDatei } from "../lib/image-size.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

// ── Migration je Ordner ──────────────────────────────────────────────────

function findeDatei(logoDir, index) {
  const treffer = fs.readdirSync(logoDir).find((f) => new RegExp(`^logo-${index}\\.`).test(f));
  return treffer ?? null;
}

function migriere(outDir) {
  const name = path.basename(outDir);
  const assetsFile = path.join(outDir, "assets.json");
  const profileFile = path.join(outDir, "ci-profile.json");
  const rawFile = path.join(outDir, "raw-signals.json");
  if (!fs.existsSync(assetsFile)) return { name, status: "übersprungen (keine assets.json)" };

  const assets = JSON.parse(fs.readFileSync(assetsFile, "utf8"));
  if (assets.logo?.length && typeof assets.logo[0] === "object") {
    return { name, status: "bereits migriert" };
  }

  const urls = fs.existsSync(rawFile)
    ? JSON.parse(fs.readFileSync(rawFile, "utf8")).asset_urls?.logoCandidates ?? []
    : [];
  const logoDir = path.join(outDir, "assets", "logo");
  const quelleSeite = fs.existsSync(profileFile)
    ? JSON.parse(fs.readFileSync(profileFile, "utf8")).meta?.quelle_url ?? null
    : null;

  // Über die URL-Liste laufen: Index i → Datei logo-${i+1}.*
  const eintraege = [];
  for (let i = 0; i < urls.length; i++) {
    const datei = findeDatei(logoDir, i + 1);
    if (!datei) continue; // Download war seinerzeit fehlgeschlagen
    const pfad = path.join("assets", "logo", datei);
    eintraege.push({
      pfad,
      quelle_url: urls[i],
      quelle_seite: quelleSeite,
      alt_text: null, // im Live-DOM verfügbar gewesen, nicht persistiert
      ...masseAusDatei(path.join(outDir, pfad)),
      rolle: "logo",
    });
  }

  // Dateien ohne URL-Eintrag (sollte nicht vorkommen) nicht verlieren.
  for (const alt of assets.logo ?? []) {
    const pfad = typeof alt === "string" ? alt : alt?.pfad;
    if (!pfad || eintraege.some((e) => e.pfad === pfad)) continue;
    eintraege.push({
      pfad, quelle_url: null, quelle_seite: quelleSeite, alt_text: null,
      ...masseAusDatei(path.join(outDir, pfad)), rolle: "logo",
    });
  }

  assets.logo = eintraege;
  fs.writeFileSync(assetsFile, JSON.stringify(assets, null, 2));

  // ci-profile.json mitziehen, damit derive.js ohne Re-Merge läuft.
  let profilInfo = "kein ci-profile.json";
  if (fs.existsSync(profileFile)) {
    const profile = JSON.parse(fs.readFileSync(profileFile, "utf8"));
    const favicon = profile.assets?.favicon ?? assets.favicon ?? null;
    profile.assets.logo = [
      ...eintraege,
      ...(favicon
        ? [{ pfad: favicon, quelle_url: null, quelle_seite: quelleSeite, alt_text: null, ...masseAusDatei(path.join(outDir, favicon)), rolle: "favicon" }]
        : []),
    ];
    fs.writeFileSync(profileFile, JSON.stringify(profile, null, 2));
    profilInfo = `${profile.assets.logo.length} Einträge`;
  }

  const mitUrl = eintraege.filter((e) => e.quelle_url).length;
  const mitMass = eintraege.filter((e) => e.breite && e.hoehe).length;
  return { name, status: `${eintraege.length} Logos (${mitUrl} mit URL, ${mitMass} mit Maßen), Profil: ${profilInfo}` };
}

// ── CLI ──────────────────────────────────────────────────────────────────

const outputRoot = path.resolve(root, process.argv[2] ?? "output");
if (!fs.existsSync(outputRoot)) {
  console.error(`Ordner nicht gefunden: ${outputRoot}`);
  process.exit(1);
}

const ordner = fs
  .readdirSync(outputRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => path.join(outputRoot, d.name));

console.log(`▶ Logo-Backfill für ${ordner.length} Ordner in ${outputRoot}`);
for (const dir of ordner) {
  const { name, status } = migriere(dir);
  console.log(`  ${name.padEnd(26)} ${status}`);
}
console.log("✔ Fertig. Danach: node derive.js output/<slug> je Ordner.");
