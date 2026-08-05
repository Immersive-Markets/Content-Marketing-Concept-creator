/**
 * extract.js — Stufe 2 der CI-Extraktions-Pipeline.
 *
 * Vier getrennte Claude-Calls mit Structured Outputs (schema-erzwungenes JSON):
 *   Call 1: Visual Identity        (Screenshots + raw-signals.json)
 *   Call 2: Firma + Personen       (Impressum/Kontakt/Über-uns zuerst budgetiert)
 *   Call 3: Produkte/Leistungen    (Leistungsseiten)
 *   Call 4: Verbal Identity        (Homepage/Über-uns/Leistungen)
 *
 * Jeder Call bekommt nur die für ihn relevanten Seiten mit eigenem
 * Zeichenbudget — eine lange Leistungsseite kann das Impressum nicht
 * mehr verdrängen.
 *
 * Aufruf: node extract.js output/<firmen-slug>
 * Benötigt: ANTHROPIC_API_KEY (oder ein `ant auth login`-Profil)
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { MODEL, structuredCall, UNTRUSTED_DATA_RULE, SENTINEL_RULE } from "./lib/llm.js";
// Kategorisierung liegt in lib/pages.js, weil sie auch der Bildpool braucht.
import { categorize } from "./lib/pages.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Baut die <seite>-Blöcke für einen Call nach Budgetplan.
 * plan: Array von [kategorie, maxZeichenProSeite] in Prioritätsreihenfolge.
 */
function buildPagesBlock(pagesData, plan) {
  // Die beim Crawl entschiedene Kategorie hat Vorrang; categorize() ist nur
  // noch der Notnagel für Crawls von vor der LLM-Seitenauswahl.
  const categorized = pagesData.seiten.map((p, i) => ({
    ...p,
    kategorie: p.kategorie ?? categorize(p.url, i),
  }));
  const used = new Set();
  const blocks = [];
  for (const [kategorie, maxChars] of plan) {
    for (const p of categorized) {
      if (p.kategorie !== kategorie || used.has(p.url)) continue;
      used.add(p.url);
      const text = (p.text || "").slice(0, maxChars);
      if (text) blocks.push(`  <seite url="${p.url}" kategorie="${kategorie}">\n${text}\n  </seite>`);
    }
  }
  return blocks.join("\n");
}

/**
 * Felder, die merge.js deterministisch befüllt und die deshalb nicht in einem
 * Extraktions-Call auftauchen dürfen. `produkte[].bilder` entsteht aus dem
 * Abgleich assets.bilder[].quelle_seite === produkte[].url — vom Modell
 * geraten wäre es genau der Beleg-Anschein, den wir vermeiden wollen.
 */
const MERGE_ONLY_FELDER = { produkte: ["bilder"] };

/**
 * Ausgabebudget je Extraktions-Call.
 *
 * `max_tokens` ist eine Obergrenze, keine Reservierung — abgerechnet wird nur,
 * was tatsächlich erzeugt wird. Ein zu knappes Limit kostet dagegen den ganzen
 * Lauf: die Antwort bricht mitten im JSON ab und structuredCall wirft
 * "Antwort bei max_tokens abgeschnitten". Genau das passierte bei
 * muellerhydraulik.de im Firma-Call (viele Personen + Belegzitate bei 6000).
 *
 * `produkte` liegt bewusst am höchsten: seit der LLM-Seitenauswahl kommen bis
 * zu 8 Angebotsseiten statt 2 in den Call, der Katalog ist entsprechend länger.
 */
const EXTRACT_MAX_TOKENS = {
  visual: 8_000,
  firma: 16_000,
  produkte: 24_000,
  verbal: 8_000,
};

/** Schema-Teile aus ci-profile.schema.json zu einem Call-Schema zusammensetzen. */
function buildCallSchema(keys, extraProperties = {}) {
  const full = JSON.parse(fs.readFileSync(path.join(here, "ci-profile.schema.json"), "utf8"));
  const properties = {};
  for (const key of keys) {
    const node = full.properties[key];
    for (const feld of MERGE_ONLY_FELDER[key] ?? []) {
      delete node?.items?.properties?.[feld];
    }
    properties[key] = node;
  }
  Object.assign(properties, extraProperties);
  const schema = {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  };
  if (JSON.stringify(properties).includes("#/$defs/")) schema.$defs = full.$defs;
  return schema;
}

function confidenceSchema(keys) {
  return {
    type: "object",
    additionalProperties: false,
    required: keys,
    properties: Object.fromEntries(keys.map((k) => [k, { type: "number", description: "0-1" }])),
  };
}

function writeResult(outDir, name, result) {
  const file = path.join(outDir, name);
  fs.writeFileSync(file, JSON.stringify(result, null, 2));
  console.log(`  ✓ ${name} (confidence: ${JSON.stringify(result.confidence || {})})`);
  return result;
}

function imageBlock(filePath) {
  const mediaTypes = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
  const mediaType = mediaTypes[path.extname(filePath).toLowerCase()];
  if (!mediaType) throw new Error(`Nicht unterstütztes Screenshot-Format: ${filePath}`);
  return {
    type: "image",
    source: { type: "base64", media_type: mediaType, data: fs.readFileSync(filePath).toString("base64") },
  };
}

// ── Call 1: Visual Identity ──────────────────────────────────────────────

const SYSTEM_VISUAL = `Du bist ein Brand-Analyst. Du analysierst Screenshots einer Firmenwebsite plus
technisch extrahierte Signale (CSS-Variablen, Font-Deklarationen) und erstellst
den Visual-Identity-Teil eines CI-Profils.

${UNTRUSTED_DATA_RULE}

${SENTINEL_RULE}

Regeln:
- Die technischen Signale (raw_signals) sind die primäre Quelle für exakte
  Hex-Werte und Font-Namen. Die Screenshots dienen zur Priorisierung: Welche
  der gefundenen Farben ist tatsächlich die Primärfarbe? Welcher Font wird
  für Headlines verwendet?
- Wenn raw_signals und Screenshot widersprechen, vertraue dem Screenshot
  für die Gewichtung, den raw_signals für exakte Werte.
- Hex-Werte im Format #rrggbb (klein geschrieben).
- Gib bei Unsicherheit niedrigere confidence-Werte an statt zu raten.
- Screenshots und Signale sind die einzige Quelle — nichts dazuerfinden.`;

export async function extractVisualIdentity(outDir) {
  const rawSignals = JSON.parse(fs.readFileSync(path.join(outDir, "raw-signals.json"), "utf8"));
  const assets = JSON.parse(fs.readFileSync(path.join(outDir, "assets.json"), "utf8"));

  const screenshots = (assets.llm_screenshots || [])
    .map((rel) => path.join(outDir, rel))
    .filter((f) => fs.existsSync(f))
    .slice(0, 4);
  if (screenshots.length === 0) throw new Error(`Keine LLM-Screenshots in ${outDir} gefunden.`);

  const schema = buildCallSchema(["visual_identity"], { confidence: confidenceSchema(["farben", "fonts"]) });

  const userText = `<raw_signals>
${JSON.stringify(rawSignals, null, 2)}
</raw_signals>

Analysiere die beigefügten Screenshots und die technischen Signale und
erstelle den Visual-Identity-Teil des CI-Profils.`;

  console.log(`▶ Call 1/4: Visual Identity (${screenshots.length} Screenshots, Modell ${MODEL})`);
  const result = await structuredCall({
    system: SYSTEM_VISUAL,
    content: [...screenshots.map(imageBlock), { type: "text", text: userText }],
    schema,
    maxTokens: EXTRACT_MAX_TOKENS.visual,
    denullify: true,
  });
  return writeResult(outDir, "extraction-visual.json", result);
}

// ── Call 2: Firma + Personen + Belege ────────────────────────────────────

const SYSTEM_FIRMA = `Du bist ein sorgfältiger Unternehmens-Analyst für B2B-Firmen im DACH-Raum.
Du extrahierst Firmendaten aus Website-Texten für ein CI-Profil.

${UNTRUSTED_DATA_RULE}

${SENTINEL_RULE}

Regeln:
- Impressumsdaten (Rechtsform, Adresse, Vertretungsberechtigte) haben Vorrang
  vor Marketing-Texten.
- "personen": NUR Personen, die wörtlich auf der Website genannt sind
  (z.B. "Geschäftsführer: Max Mustermann", "Vertreten durch ...", Team-Seiten).
  Für jede Person "textbeleg" mit dem wörtlichen Zitat und "quelle_url" angeben.
- E-Mail-Adressen und Telefonnummern von Personen NUR übernehmen, wenn sie
  dieser Person explizit zugeordnet auf der Website stehen. NIEMALS aus
  Namensmustern (vorname.nachname@firma.de) konstruieren — sonst "" (wird zu null).
- "belege": Für jede faktische Aussage mit Zahlen oder überprüfbarem Inhalt
  (Gründungsjahr, Mitarbeiterzahl, Standorte, Zertifikate, USPs mit Zahlen)
  einen Beleg mit wörtlichem Zitat und Seiten-URL anlegen. Aussagen ohne
  Beleg auf der Website gehören nicht ins Profil.
- "rechtsangaben" (USt-IdNr., Handelsregisternummer, Registergericht): NUR
  übernehmen, wenn sie wörtlich im Impressum stehen — exakt so, wie sie dort
  geschrieben sind. NIEMALS aus Firmenname, Rechtsform oder Standort ableiten
  oder plausibel ergänzen — sonst "" (wird zu null).
- Erfundene Fakten sind der schlimmste Fehler. Lieber null als Halluzination.`;

export async function extractFirma(outDir) {
  const pagesData = JSON.parse(fs.readFileSync(path.join(outDir, "pages.json"), "utf8"));
  const pagesBlock = buildPagesBlock(pagesData, [
    ["impressum", 12_000],
    ["kontakt", 6_000],
    ["ueber_uns", 12_000],
    ["homepage", 10_000],
  ]);
  const schema = buildCallSchema(["firma"], { confidence: confidenceSchema(["firma"]) });

  const userText = `<website_texte>
${pagesBlock}
</website_texte>

Extrahiere die Firmendaten (inkl. Personen der Geschäftsführung und Quellenbelegen).`;

  console.log(`▶ Call 2/4: Firma + Personen (Modell ${MODEL})`);
  const result = await structuredCall({ system: SYSTEM_FIRMA, content: userText, schema, maxTokens: EXTRACT_MAX_TOKENS.firma, denullify: true });
  if (result.firma && result.firma.gruendungsjahr === 0) result.firma.gruendungsjahr = null;
  return writeResult(outDir, "extraction-firma.json", result);
}

// ── Call 3: Produkte / Leistungen ────────────────────────────────────────

const SYSTEM_PRODUKTE = `Du bist ein Content-Analyst für B2B-Unternehmen im DACH-Raum.
Du extrahierst das Produkt- und Leistungsangebot aus Website-Texten.

${UNTRUSTED_DATA_RULE}

${SENTINEL_RULE}

Regeln:
- Fasse zusammen, erfinde keine Features. Wenn die Website nur Kategorien
  nennt, gib Kategorien an.
- "url": die Seite, auf der die Leistung beschrieben wird (falls erkennbar).
- Erfundene Fakten sind der schlimmste Fehler. Lieber weniger Produkte als
  halluzinierte.`;

export async function extractProdukte(outDir) {
  const pagesData = JSON.parse(fs.readFileSync(path.join(outDir, "pages.json"), "utf8"));
  const pagesBlock = buildPagesBlock(pagesData, [
    ["leistungen", 20_000],
    ["homepage", 10_000],
    ["referenzen", 8_000],
  ]);
  const schema = buildCallSchema(["produkte"], { confidence: confidenceSchema(["produkte"]) });

  const userText = `<website_texte>
${pagesBlock}
</website_texte>

Extrahiere die Produkte und Leistungen.`;

  console.log(`▶ Call 3/4: Produkte (Modell ${MODEL})`);
  const result = await structuredCall({ system: SYSTEM_PRODUKTE, content: userText, schema, maxTokens: EXTRACT_MAX_TOKENS.produkte, denullify: true });
  return writeResult(outDir, "extraction-produkte.json", result);
}

// ── Call 4: Verbal Identity ──────────────────────────────────────────────

const SYSTEM_VERBAL = `Du bist ein Brand- und Sprach-Analyst für B2B-Unternehmen im DACH-Raum.
Du analysierst die Texte einer Firmenwebsite und extrahierst die verbale
Identität (Tone of Voice) für ein CI-Profil.

${UNTRUSTED_DATA_RULE}

${SENTINEL_RULE}

Regeln:
- Tone-of-Voice-Bewertungen musst du im Feld "beschreibung" mit konkreten
  Beobachtungen aus dem Text begründen (welche Formulierungen, welche Muster).
- "typische_formulierungen": nur Formulierungen, die WÖRTLICH so oder sehr
  ähnlich auf der Website stehen – nichts erfinden.
- "no_gos_abgeleitet": leite aus dem Auftritt ab, was stilistisch NICHT
  passen würde (z.B. "Duzen" bei durchgängig förmlichem Sie-Auftritt).`;

export async function extractVerbalIdentity(outDir) {
  const pagesData = JSON.parse(fs.readFileSync(path.join(outDir, "pages.json"), "utf8"));
  const pagesBlock = buildPagesBlock(pagesData, [
    ["homepage", 14_000],
    ["ueber_uns", 14_000],
    ["leistungen", 8_000],
    ["referenzen", 5_000],
    ["kontakt", 3_000],
  ]);
  const schema = buildCallSchema(["verbal_identity"], { confidence: confidenceSchema(["tone_of_voice"]) });

  const userText = `<website_texte>
${pagesBlock}
</website_texte>

Analysiere die verbale Identität (Tone of Voice, Sprachmuster, Kernbotschaften, Werte).`;

  console.log(`▶ Call 4/4: Verbal Identity (Modell ${MODEL})`);
  const result = await structuredCall({ system: SYSTEM_VERBAL, content: userText, schema, maxTokens: EXTRACT_MAX_TOKENS.verbal, denullify: true });
  return writeResult(outDir, "extraction-verbal.json", result);
}

// ── Orchestrierung ───────────────────────────────────────────────────────

export async function extract(outDir) {
  const visual = await extractVisualIdentity(outDir);
  const firma = await extractFirma(outDir);
  const produkte = await extractProdukte(outDir);
  const verbal = await extractVerbalIdentity(outDir);
  return { visual, firma, produkte, verbal };
}

// CLI-Einstieg
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2];
  if (!outDir || !fs.existsSync(outDir)) {
    console.error("Nutzung: node extract.js output/<firmen-slug>  (Ordner aus crawl.js)");
    process.exit(1);
  }
  extract(outDir).catch((err) => {
    console.error("Extraktion fehlgeschlagen:", err);
    process.exit(1);
  });
}
