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

/** Pfad-Vergleich ohne abschließenden Slash — "/armaturen" == "/armaturen/". */
function pfadSchluessel(url) {
  try {
    return new URL(url).pathname.replace(/\/+$/, "") || "/";
  } catch {
    return null;
  }
}

/**
 * Produktkatalog belastbar machen: URL gegen die tatsächlich gecrawlten Seiten
 * prüfen, dann die Bilder dieser Seite deterministisch anhängen.
 *
 * Beim Echtermann-Lauf trugen alle sechs Produkte `url: "https://echtermann.de/"`
 * — das Modell hatte nur die Homepage gesehen und die URL geraten. Eine geratene
 * URL ist schlimmer als keine: sie sieht wie ein Beleg aus. Deshalb hier
 * entweder ein Treffer aus der Crawl-Liste oder `null`.
 *
 * Die Bildzuordnung braucht bewusst KEIN LLM: assets.bilder[].quelle_seite und
 * produkte[].url zeigen auf dieselbe Seite, der Abgleich ist nachprüfbar und
 * kann nichts erfinden.
 *
 * Bilder werden aber NUR von echten Angebotsseiten übernommen. Zeigt die
 * Produkt-URL auf die Homepage — der Normalfall, wenn keine Produktseite
 * gecrawlt wurde —, bekämen sonst alle Produkte denselben Satz Homepage-Bilder
 * als angebliche Produktfotos. Sechs Produkte mit identischen "Belegen" sind
 * schlechter als sechs ohne.
 */
const BILDFAEHIGE_KATEGORIEN = new Set(["leistungen", "referenzen"]);

function verknuepfeProdukte(produkte, gecrawlteSeiten, bilder, kategorien = {}) {
  const seitenNachPfad = new Map();
  const kategorieNachPfad = new Map();
  for (const url of gecrawlteSeiten) {
    const key = pfadSchluessel(url);
    if (!key) continue;
    seitenNachPfad.set(key, url);
    kategorieNachPfad.set(key, kategorien[url] ?? null);
  }

  const bilderNachSeite = new Map();
  for (const b of bilder) {
    const key = pfadSchluessel(b.quelle_seite);
    if (!key) continue;
    if (!bilderNachSeite.has(key)) bilderNachSeite.set(key, []);
    bilderNachSeite.get(key).push(b.pfad);
  }

  return produkte.map((p) => {
    const key = pfadSchluessel(p.url);
    const treffer = key ? seitenNachPfad.get(key) : null;
    const bildfaehig = treffer && BILDFAEHIGE_KATEGORIEN.has(kategorieNachPfad.get(key));
    return {
      ...p,
      url: treffer ?? null,
      bilder: bildfaehig ? (bilderNachSeite.get(key) ?? []) : [],
    };
  });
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

  // Vor dem Profil-Literal, weil der Produktkatalog beides braucht.
  const seitenUrls = pagesData.seiten.map((p) => p.url);
  const bilderNorm = normalizeBilder(assets.bilder);
  // url → kategorie, damit lib/pages.js die beim Crawl getroffene Entscheidung
  // liest statt sie aus dem Pfad neu zu raten.
  const seitenKategorienMap = Object.fromEntries(
    pagesData.seiten.filter((p) => p.kategorie).map((p) => [p.url, p.kategorie])
  );

  const profile = {
    meta: {
      schema_version: 2,
      quelle_url: pagesData.quelle_url,
      extrahiert_am: new Date().toISOString(),
      gecrawlte_seiten: seitenUrls,
      seiten_kategorien: seitenKategorienMap,
      // Datenlücken aus dem Crawl durchreichen — generate.js hebt sie in den
      // QA-Report und degradiert dort den Status.
      auswahl_methode: pagesData.auswahl_methode ?? null,
      datenluecken: pagesData.datenluecken ?? [],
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
    produkte: verknuepfeProdukte(
      (produkte.produkte ?? []).filter((p) => p?.name),
      seitenUrls,
      bilderNorm,
      seitenKategorienMap
    ),
    assets: {
      logo: normalizeLogos(assets.logo, assets.favicon),
      favicon: assets.favicon ?? null,
      bilder: bilderNorm,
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
