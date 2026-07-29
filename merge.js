/**
 * merge.js — Stufe 3 der CI-Extraktions-Pipeline.
 *
 * Führt die vier Extraktions-Ergebnisse und die lokalen Asset-Pfade zum
 * finalen ci-profile.json zusammen und validiert gegen
 * ci-profile.schema.json (ajv).
 *
 * Der frühere Reparatur-Call an Claude ist entfallen: Die Extraktion nutzt
 * Structured Outputs, die Schema-Konformität bereits bei der Generierung
 * erzwingen. Schlägt die AJV-Validierung dennoch fehl (z.B. Constraint,
 * das die API nicht prüft), bricht der Merge hart ab.
 *
 * Aufruf: node merge.js output/<firmen-slug>
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createValidator } from "./lib/validate.js";
import { checkProfileQuality, formatQualityReport } from "./lib/quality-gate.js";

const here = path.dirname(fileURLToPath(import.meta.url));

function loadJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/**
 * Social-Profile: der deterministische Link-Fund aus dem Crawl gewinnt gegen
 * die LLM-Extraktion — genau wie bei Farben und Fonts. Das Modell sieht nur
 * Fließtext und kann Footer-Links per Definition nicht kennen; was es hier
 * liefert, ist bestenfalls aus dem Text abgelesen, schlimmstenfalls geraten.
 */
function mergeSocial(ausExtraktion, ausCrawl) {
  const social = { linkedin: null, instagram: null, facebook: null, youtube: null, xing: null, tiktok: null };
  for (const key of Object.keys(social)) {
    social[key] = ausCrawl?.[key] || ausExtraktion?.[key] || null;
  }
  return social;
}

/** Alte assets.json-Einträge (bilder als String-Pfade) auf das V2-Format heben. */
function normalizeBilder(bilder) {
  return (bilder || []).map((b) =>
    typeof b === "string"
      ? { pfad: b, quelle_url: null, quelle_seite: null, alt_text: null, breite: null, hoehe: null }
      : b
  );
}

/**
 * Logos auf das Objektformat heben. Alte assets.json kennt nur Pfad-Strings —
 * ohne quelle_url bleibt die Zuordnung zur primaer_url offen, resolveLogo()
 * fällt dann auf die Maß-Heuristik zurück (siehe lib/logo.js).
 */
function normalizeLogos(logos, favicon) {
  const eintraege = (logos || []).map((l) =>
    typeof l === "string"
      ? { pfad: l, quelle_url: null, quelle_seite: null, alt_text: null, breite: null, hoehe: null, rolle: "logo" }
      : { quelle_url: null, quelle_seite: null, alt_text: null, breite: null, hoehe: null, rolle: "logo", ...l }
  );
  // Das Favicon bleibt im Bestand (Deck/Landing greifen darauf zurück), wird
  // aber als solches markiert und ist damit kein Wortmarken-Kandidat mehr.
  if (favicon && !eintraege.some((l) => l.pfad === favicon)) {
    eintraege.push({
      pfad: favicon, quelle_url: null, quelle_seite: null,
      alt_text: null, breite: null, hoehe: null, rolle: "favicon",
    });
  }
  return eintraege;
}

export async function merge(outDir) {
  const pagesData = loadJson(path.join(outDir, "pages.json"));
  const assets = loadJson(path.join(outDir, "assets.json"));
  const visual = loadJson(path.join(outDir, "extraction-visual.json"));
  const firma = loadJson(path.join(outDir, "extraction-firma.json"));
  const produkte = loadJson(path.join(outDir, "extraction-produkte.json"));
  const verbal = loadJson(path.join(outDir, "extraction-verbal.json"));
  const rawSignalsFile = path.join(outDir, "raw-signals.json");
  const rawSignals = fs.existsSync(rawSignalsFile) ? loadJson(rawSignalsFile) : {};

  const profile = {
    meta: {
      schema_version: 2,
      quelle_url: pagesData.quelle_url,
      extrahiert_am: new Date().toISOString(),
      gecrawlte_seiten: pagesData.seiten.map((p) => p.url),
      extraktions_confidence: {
        farben: visual.confidence?.farben ?? null,
        fonts: visual.confidence?.fonts ?? null,
        firma: firma.confidence?.firma ?? null,
        tone_of_voice: verbal.confidence?.tone_of_voice ?? null,
        produkte: produkte.confidence?.produkte ?? null,
      },
    },
    // Default für Extraktionen von vor der rechtsangaben-Erweiterung —
    // vorhandene Daten überschreiben ihn per Spread.
    firma: {
      rechtsangaben: { ust_id: null, handelsregister: null, registergericht: null },
      ...firma.firma,
      personen: (firma.firma?.personen ?? []).filter((p) => p?.name),
      kontakt: {
        email: null, telefon: null, adresse: null,
        ...firma.firma?.kontakt,
        social: mergeSocial(firma.firma?.kontakt?.social, rawSignals.social_profile),
      },
    },
    visual_identity: visual.visual_identity,
    verbal_identity: verbal.verbal_identity,
    // Einträge ohne Namen sind unbrauchbar und würden — da "name" hier ein
    // Pflicht-String ist — nur die Schema-Validierung sprengen.
    produkte: (produkte.produkte ?? []).filter((p) => p?.name),
    assets: {
      logo: normalizeLogos(assets.logo, assets.favicon),
      favicon: assets.favicon ?? null,
      bilder: normalizeBilder(assets.bilder),
      screenshots: assets.screenshots || [],
      fonts: [],
    },
  };

  // Favicon-URL im visual_identity-Teil auf lokalen Pfad ergänzen, falls leer
  if (profile.visual_identity?.logo && !profile.visual_identity.logo.favicon_url && assets.favicon) {
    profile.visual_identity.logo.favicon_url = assets.favicon;
  }

  const { validate } = createValidator(path.join(here, "ci-profile.schema.json"));
  if (!validate(profile)) {
    fs.writeFileSync(path.join(outDir, "ci-profile.invalid.json"), JSON.stringify(profile, null, 2));
    console.error("✗ Schema-Validierung fehlgeschlagen:");
    console.error(JSON.stringify(validate.errors, null, 2));
    throw new Error(
      "ci-profile.invalid.json geschrieben – Profil ist NICHT schema-valide. " +
      "Extraktion prüfen/wiederholen (kein automatischer Reparatur-Call mehr)."
    );
  }

  // Struktur stimmt — jetzt der Inhalt. Ein Profil aus lauter Nullwerten ist
  // schema-valide, aber als Leadmagnet-Basis wertlos.
  const quality = checkProfileQuality(profile);
  const report = formatQualityReport(quality);
  if (!quality.ok) {
    fs.writeFileSync(path.join(outDir, "ci-profile.invalid.json"), JSON.stringify(profile, null, 2));
    console.error("✗ Qualitätsprüfung fehlgeschlagen:");
    console.error(report);
    throw new Error(
      "ci-profile.invalid.json geschrieben – Profil ist strukturell valide, aber inhaltlich leer. " +
      "Crawl/Extraktion nachbessern (siehe Diagnose oben)."
    );
  }
  if (report) console.warn(report);

  const outFile = path.join(outDir, "ci-profile.json");
  fs.writeFileSync(outFile, JSON.stringify(profile, null, 2));
  console.log(`✔ Validiertes CI-Profil: ${outFile}`);
  return outFile;
}

// CLI-Einstieg
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2];
  if (!outDir || !fs.existsSync(outDir)) {
    console.error("Nutzung: node merge.js output/<firmen-slug>  (Ordner aus crawl.js + extract.js)");
    process.exit(1);
  }
  merge(outDir).catch((err) => {
    console.error("Merge fehlgeschlagen:", err.message);
    if (err.validationErrors) console.error(JSON.stringify(err.validationErrors, null, 2));
    process.exit(1);
  });
}
