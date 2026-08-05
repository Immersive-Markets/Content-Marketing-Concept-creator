/**
 * generate.js — Stufe 5: Marketing-Starterpaket erzeugen.
 *
 * Zwei Structured-Output-Calls an Claude:
 *   Call A: Strategie + 4-Wochen-Contentplan (12 Einträge, 4x je Kanal)
 *   Call B: 12 plattformspezifische Social Posts — einer je Contentplan-Eintrag
 *           (4x LinkedIn/Instagram/Facebook, mit Datum aus dem Plan)
 *
 * Visitenkarten-Daten und QA-Report entstehen deterministisch (kein LLM nötig).
 *
 * Modi:
 *   Standard  : KI-Generierung. Fehler brechen die Pipeline hart ab —
 *               es gibt bewusst KEINEN stillen Fallback auf Templates.
 *   --offline : Deterministischer Testmodus ohne API-Kosten. Erzeugt klar
 *               markierte Platzhaltertexte, nur für Entwicklung/Rendering-Tests.
 *
 * Aufruf: node generate.js output/<firmen-slug> [--offline]
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { MODEL, FAST_MODEL, structuredCall, UNTRUSTED_DATA_RULE } from "./lib/llm.js";
import { createValidator, assertValid } from "./lib/validate.js";
import { readJson, writeJson, asArray } from "./lib/io.js";
import { firstSentence, slugify } from "./lib/text.js";
import { nextMonday, addDays, isoDate } from "./lib/dates.js";
import { assignLayouts, expectedLayoutCount, imagePool, layoutMeta } from "./lib/layout.js";
import { assignTemplates } from "./lib/social-image-templates.js";
import { LOGO_GRUENDE_BELASTBAR } from "./lib/logo.js";
import { hasOpenRouterKey } from "./lib/openrouter-image.js";
import { seitenKategorien } from "./lib/pages.js";
import { auditSite } from "./lib/seo-audit.js";
import { deriveMarketingInput } from "./derive.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const packageSchemaFile = path.join(here, "schemas", "marketing-package.schema.json");

const MAX_BUSINESS_CARDS = 3;

/**
 * Ausgabebudget je KI-Call in diesem Modul.
 *
 * max_tokens ist eine Obergrenze, keine Reservierung — abgerechnet wird nur,
 * was tatsächlich erzeugt wird. Ein knappes Limit spart also nichts, kostet im
 * Ernstfall aber den ganzen Lauf: bei muellerhydraulik.de brach der Posts-Call
 * mit "Antwort bei max_tokens (20000) abgeschnitten" ab, dann erneut im
 * Wiederholungsversuch (Netzwerk-Timeout danach ist ein Folgefehler des ersten
 * Abbruchs, kein eigenständiges Problem).
 *
 * posts liegt bewusst am höchsten: seit produkt_ref (mind. 4 begründete
 * Produktbindungen) und dem auf 30 statt 12 Bilder gewachsenen Bild-Katalog
 * ist sowohl der Kontext als auch die pro Post verlangte Begründungstiefe
 * größer als beim ursprünglichen Limit. bildKatalog selbst ist aus demselben
 * Grund angehoben — 30 statt 12 Bildbewertungen im Ausgabe-JSON.
 */
const GENERATE_MAX_TOKENS = {
  bildKatalog: 8_000,
  strategyAndPlan: 20_000,
  posts: 32_000,
  seoAndFlyer: 12_000,
  pitch: 16_000,
};

/**
 * Wie viele Foto-Slots höchstens per KI-Motiv gefüllt werden dürfen.
 *
 * Zwei, nicht sechs: ein Kit, dessen Fotowelt mehrheitlich generiert ist, zeigt
 * nicht mehr die Firma, sondern eine Behauptung über sie. Der Crawl-Pool bleibt
 * die Hauptquelle; die KI schließt Lücken.
 */
const MAX_KI_MOTIVE = 2;
/** Rollen-Ranking für die Visitenkarten-Auswahl: Index = Rang, kein Treffer = ganz hinten. */
const ROLE_RANK = [
  /geschäftsführ|geschaeftsfuehr|vorstand|inhaber|gründer|gruender|founder|chief\s+\w+\s+officer|\bc[eofist]o\b|präsident|praesident|president/i,
  /director|leitung|leiter|head of|prokurist|chairman|managing/i,
];

/** Teilschema aus marketing-package.schema.json für einen einzelnen Call. */
function subSchema(keys) {
  const full = readJson(packageSchemaFile);
  const properties = {};
  for (const key of keys) properties[key] = full.properties[key];
  return { type: "object", additionalProperties: false, required: keys, properties };
}

/**
 * template, layout und colorway setzt der Code deterministisch NACH dem Call —
 * das Modell darf sie gar nicht erst liefern. Entfernt sie aus einem
 * social_posts-Teilschema, damit API-Schema und Validator denselben Vertrag
 * prüfen (echte Teilmenge der einen Schema-Datei).
 * Mutiert gefahrlos: subSchema() liest die Datei bei jedem Aufruf neu.
 */
function omitVisualKeys(schema, keys) {
  const visual = schema.properties.social_posts.items.properties.visual;
  for (const key of keys) delete visual.properties[key];
  visual.required = visual.required.filter((key) => !keys.includes(key));
  return schema;
}

/** Vom Modell zu liefernder Teil des Posts-Schemas (ohne deterministische Felder). */
const postsRequestSchema = () => omitVisualKeys(subSchema(["social_posts"]), ["template", "layout", "colorway"]);

/**
 * Call C liefert nur die Text-Teile: seo.checks kommt deterministisch aus dem
 * Audit, flyer.contact/qr_target/template aus buildFlyer(). Die nullable
 * Felder liegen alle im deterministischen Teil — das API-Schema bleibt
 * dadurch frei von Union-Typen (16er-Limit).
 */
function seoFlyerRequestSchema() {
  const schema = subSchema(["seo", "flyer"]);
  delete schema.properties.seo.properties.checks;
  schema.properties.seo.required = schema.properties.seo.required.filter((k) => k !== "checks");
  const omit = ["contact", "qr_target", "template"];
  for (const key of omit) delete schema.properties.flyer.properties[key];
  schema.properties.flyer.required = schema.properties.flyer.required.filter((k) => !omit.includes(k));
  return schema;
}

function compilePartValidator(schema) {
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv.compile(schema);
}

/** Kompakte Profil-Sicht für die Prompts (ohne Screenshots/Pfad-Ballast). */
function compactProfile(profile) {
  return {
    firma: {
      name: profile.firma?.name,
      claim_slogan: profile.firma?.claim_slogan,
      branche: profile.firma?.branche,
      kurzbeschreibung: profile.firma?.kurzbeschreibung,
      standort: profile.firma?.standort,
      zielgruppe: profile.firma?.zielgruppe,
      usps: profile.firma?.usps,
      belege: profile.firma?.belege,
    },
    verbal_identity: profile.verbal_identity,
    bildsprache: profile.visual_identity?.bildsprache,
    produkte: asArray(profile.produkte).map((p) => ({
      name: p.name,
      kategorie: p.kategorie,
      kurzbeschreibung: p.kurzbeschreibung,
      nutzenversprechen: p.nutzenversprechen,
      zielgruppe: p.zielgruppe,
      url: p.url,
      // Pfade der Bilder VON DIESER Produktseite (merge.js, deterministisch
      // über quelle_seite). Das Modell soll Produkte mit echtem Bildmaterial
      // im Contentplan bevorzugen.
      bilder: asArray(p.bilder),
    })),
  };
}

/**
 * Bilder, die dem Modell zur Auswahl angeboten werden — NUR aus dem kuratierten
 * Pool. Vorher standen hier die ersten zwölf Rohbilder, also auch Partnerlogos
 * und Zertifikatssiegel: das Modell wählte sie, assignLayouts() verwarf sie
 * mangels Pool-Zugehörigkeit, und der Post fiel auf die Rotation zurück.
 */
function bilderListe(profile, outDir) {
  const { pool } = imagePool(profile, outDir);
  const nachPfad = new Map(
    asArray(profile.assets?.bilder)
      .map((b) => (typeof b === "string" ? { pfad: b } : b))
      .map((b) => [b.pfad, b])
  );
  const kategorien = seitenKategorien(
    asArray(profile.meta?.gecrawlte_seiten),
    profile.meta?.seiten_kategorien
  );
  // Deckel von 12 auf 30: die 12 stammen aus einer Zeit, in der der Pool nach
  // den Filtern ohnehin winzig war (bei Echtermann: ein einziges Bild), und
  // waren nie bindend. Mit korrigierter srcset-Auswahl und bis zu 14 gecrawlten
  // Seiten wäre alles darüber nie bewertet worden und damit unbenutzbar.
  return pool.slice(0, MAX_KATALOG_BILDER).map((pfad) => {
    const b = nachPfad.get(pfad) ?? {};
    return {
      pfad,
      alt_text: b.alt_text ?? null,
      quelle_seite: b.quelle_seite ?? null,
      // Signal, kein Filter: "referenzen" kann eigene Projektfotos ODER
      // Kundenlogos bedeuten — das Modell soll den Unterschied sehen.
      seiten_kategorie: kategorien.get(b.quelle_seite) ?? null,
      breite: b.breite ?? null,
      hoehe: b.hoehe ?? null,
    };
  });
}

// ── Bild-Katalog (Vision-Call) ───────────────────────────────────────────

const BILD_MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp" };
/** Über dieser Größe wird ein Bild nicht mitgeschickt (Request-Budget). */
const MAX_BILD_BYTES = 3 * 1024 * 1024;
/**
 * Harte API-Grenze: bei Multi-Image-Requests weist die Anthropic-API jedes Bild
 * ab, dessen Kantenlänge 2000 px übersteigt — mit HTTP 400 für den GESAMTEN
 * Call. Aufgefallen an Hydrokomps 6560×4373-Pressefotos, die der ganze Lauf mit
 * "Pipeline fehlgeschlagen" quittierte.
 *
 * crawl.js deckelt die Anfrage bereits auf 2000 px, aber nur bei Websites mit
 * Bildproxy. Wer ein großes Original direkt ausliefert, kommt hier an — deshalb
 * steht die Grenze dort, wo sie gilt. Betroffene Bilder bleiben im Pool und
 * damit verwendbar; sie bekommen nur keine Motivbeschreibung.
 */
const MAX_BILD_KANTE = 2000;
/** Sicherheitsdeckel für den Vision-Katalog — greift nur bei Ausreißern. */
const MAX_KATALOG_BILDER = 30;

const bildKatalogSchema = () => ({
  type: "object",
  additionalProperties: false,
  required: ["bilder"],
  properties: {
    bilder: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["pfad", "brauchbar", "motiv", "eignung", "qualitaet"],
        properties: {
          pfad: { type: "string" },
          brauchbar: { type: "boolean" },
          motiv: { type: "string" },
          eignung: { type: "array", items: { type: "string" } },
          qualitaet: { type: "integer" },
        },
      },
    },
  },
});

/**
 * Sichtprüfung der Poolbilder, VOR der Post-Generierung.
 *
 * Bis hierher war die Bildzuordnung reine Rotation: assignLayouts() verteilte
 * die Bilder per Cursor über die Posts, und der QA-Report sagte das auch so —
 * „kein inhaltlicher Bezug zwischen Bild und Aussage geprüft". Genau diese
 * Passung ist aber der Unterschied zwischen automatisiert und gestaltet.
 *
 * Der Katalog leistet zweierlei: er beschreibt, WAS auf jedem Bild zu sehen
 * ist (damit das Modell begründet wählen kann), und er sortiert aus, was die
 * Heuristiken in lib/layout.js nicht sehen können — Screenshots, Diagramme,
 * unbekannte Fremdmarken.
 */
export async function katalogisiereBilder(profile, outDir) {
  const liste = bilderListe(profile, outDir);
  if (!liste.length) return [];

  const blocks = [];
  const mitgeschickt = [];
  const uebersprungen = [];
  for (const bild of liste) {
    const file = path.resolve(outDir, bild.pfad);
    const mime = BILD_MIME[path.extname(file).toLowerCase()];
    if (!mime || !fs.existsSync(file)) continue;
    const buf = fs.readFileSync(file);
    if (buf.length > MAX_BILD_BYTES) continue;
    if (Math.max(bild.breite ?? 0, bild.hoehe ?? 0) > MAX_BILD_KANTE) {
      uebersprungen.push(bild.pfad);
      continue;
    }
    blocks.push({
      type: "text",
      text: `Bild ${JSON.stringify(bild.pfad)} — alt_text: ${JSON.stringify(bild.alt_text)}, Fundseite: ${bild.seiten_kategorie ?? "unbekannt"}, ${bild.breite ?? "?"}×${bild.hoehe ?? "?"}`,
    });
    blocks.push({ type: "image", source: { type: "base64", media_type: mime, data: buf.toString("base64") } });
    mitgeschickt.push(bild.pfad);
  }
  if (uebersprungen.length) {
    console.warn(
      `  ⚠ ${uebersprungen.length} Bild(er) über ${MAX_BILD_KANTE} px nicht katalogisiert ` +
      "(API-Grenze für Multi-Image-Requests) — im Pool, aber ohne Motivbeschreibung."
    );
  }
  if (!blocks.length) return [];

  const system = `Du katalogisierst Bilder von einer Firmenwebsite für die Verwendung in
Social-Media-Motiven dieser Firma.

${UNTRUSTED_DATA_RULE}

Beurteile jedes Bild einzeln und gib für jedes einen Eintrag zurück:
- pfad: exakt der mitgelieferte Pfad.
- brauchbar: false, wenn das Bild als Motiv unbrauchbar ist. Unbrauchbar sind
  insbesondere: Logos oder Wortmarken (eigene wie fremde), Logo-Kacheln von
  Partnern oder Kunden, Zertifikats- und Prüfsiegel, Screenshots von Websites
  oder Software, Diagramme, reine Textgrafiken, Platzhalter- und Stockmotive
  ohne Bezug, stark beschnittene oder unscharfe Bilder. Zeigt ein Bild die
  Marke eines DRITTEN Unternehmens, ist es immer unbrauchbar.
  Echte Motive — Gebäude, Fertigung, Produkte, Menschen bei der Arbeit,
  Projekte, Messestände — sind brauchbar.
- motiv: ein Satz, was konkret zu sehen ist. Nichts hinzuerfinden.
- eignung: 2–4 Stichworte, zu welchen Aussagen das Bild passt
  (z.B. "Fertigungstiefe", "Standort", "Teamkultur", "Produktdetail").
- qualitaet: 1 (unbrauchbar) bis 5 (starkes Motiv), bezogen auf die Eignung
  als Social-Media-Bild.

Antworte auf Deutsch.`;

  const content = [
    { type: "text", text: `Firma: ${profile.firma?.name ?? "unbekannt"}${profile.firma?.branche ? ` (${profile.firma.branche})` : ""}. Es folgen ${mitgeschickt.length} Bilder.` },
    ...blocks,
    { type: "text", text: "Katalogisiere alle Bilder — genau einen Eintrag je mitgeliefertem Pfad." },
  ];

  const result = await structuredCall({
    system, content, schema: bildKatalogSchema(), maxTokens: GENERATE_MAX_TOKENS.bildKatalog, model: FAST_MODEL,
  });
  // Nur Einträge behalten, die auf einen tatsächlich geschickten Pfad zeigen.
  const erlaubt = new Set(mitgeschickt);
  return asArray(result.bilder).filter((b) => erlaubt.has(b.pfad));
}

/**
 * Posts mit produkt_ref bekommen ein Bild VON DER PRODUKTSEITE vorbelegt.
 *
 * Der Bezug ist hier deterministisch belegt und nicht geraten: das Bild stammt
 * nachweislich von genau der Seite, die das Produkt beschreibt
 * (assets.bilder[].quelle_seite === produkte[].url, verknüpft in merge.js).
 * Deshalb bekommt der Post auch eine echte bild_begruendung — assignLayouts
 * wertet einen Pick ohne Begründung sonst als blinden Griff ins Regal.
 *
 * Nur wenn das Modell nicht bereits selbst ein Bild gewählt hat: dessen
 * inhaltliche Wahl aus dem Bild-Katalog ist die feinere.
 */
function belegeProduktBilder(posts, profile, poolSet) {
  const nachName = new Map(
    asArray(profile.produkte)
      .filter((p) => p?.name)
      .map((p) => [p.name.toLowerCase(), p])
  );
  const belegt = new Set(
    asArray(posts).map((p) => p.visual?.asset_path).filter(Boolean)
  );
  let vorbelegt = 0;

  for (const post of asArray(posts)) {
    const ref = String(post.produkt_ref ?? "").trim();
    if (!ref || !post.visual || post.visual.asset_path) continue;
    const produkt = nachName.get(ref.toLowerCase());
    if (!produkt) continue;
    const bild = asArray(produkt.bilder).find((b) => poolSet.has(b) && !belegt.has(b));
    if (!bild) continue;
    belegt.add(bild);
    post.visual.asset_path = bild;
    post.visual.bild_begruendung =
      `Motiv von der Produktseite „${produkt.name}“ (${produkt.url}) — Bildquelle und Beitragsthema sind dieselbe Seite.`;
    vorbelegt++;
  }
  return vorbelegt;
}

/** Call ausführen, Teilergebnis gegen das Schema prüfen, bei Fehler genau einmal wiederholen. */
async function validatedCall(label, fn, validate) {
  const attempt = async () => {
    const result = await fn();
    assertValid(result, validate, label);
    return result;
  };
  try {
    return await attempt();
  } catch (error) {
    console.warn(`⚠ ${label} fehlgeschlagen (${error.message}) – ein Wiederholungsversuch.`);
    return attempt();
  }
}

// ── KI-Generierung ───────────────────────────────────────────────────────

const SYSTEM_BASE = `Du entwickelst ein kompaktes Marketing-Starterpaket (Leadmagnet) für ein
Unternehmen im DACH-Raum. Alle Inhalte auf Deutsch.

${UNTRUSTED_DATA_RULE}

Faktendisziplin:
- <marketing_input> trennt facts (belegt), inferences (Ableitungen) und
  defaults (Systemannahmen). Behandle inferences und defaults als Annahmen,
  niemals als Fakten.
- Zahlen, Zertifikate, Referenzen, Kundennamen: NUR verwenden, wenn sie in
  den facts oder belege mit Zitat vorhanden sind. Nichts erfinden.
- Keine unbelegten Superlative. Persönliche Kontaktdaten niemals aus
  Namensmustern konstruieren.
- Alle Inhalte bleiben im Status "needs_review".`;

async function generateStrategyAndPlan(profile, input, startDate) {
  const social = detectSocialPresence(profile);
  const system = `${SYSTEM_BASE}

Aufgabe: Erstelle "strategy" (Marketingstrategie) und "content_plan"
(4-Wochen-Redaktionsplan) für den Leadmagneten.

Regeln für die Strategie:
- Übernimm die Kanalpriorisierung aus channel_scores; begründe die Rollen.
- content_pillars der Strategie bauen auf den content_pillars des Inputs auf
  (gleiche ids verwenden); example_topics konkret aus Produkten/Leistungen.
- Alle übernommenen Annahmen explizit in "assumptions" aufführen.
- Bereits verlinkte Profile (siehe <social_praesenz>) sind KEIN Neuaufbau:
  Für diese Kanäle geht es um regelmäßige Bespielung, nicht um "Präsenz
  aufbauen". Formuliere die Rolle entsprechend.
${SOCIAL_RULE}
- Tonalität: ${input.guardrails.tone.join(", ") || "professionell, klar"}. ${input.guardrails.claims_policy}

Regeln für den Contentplan:
- Genau 12 Einträge, verteilt über 4 Wochen ab ${isoDate(startDate)}.
- Plattform-Verteilung: GENAU 4× linkedin, 4× instagram, 4× facebook (je Kanal 4 Beiträge).
- Pro Woche 3 Beiträge; die Kanäle über die 4 Wochen ausgewogen streuen (nicht drei gleiche Kanäle in einer Woche).
- Reihenfolge nach date aufsteigend; realistische Wochentage (Mo–Fr).
- pillar_id nur aus den ids der content_pillars.
- source_refs: konkrete URLs aus den gelieferten Daten (Produkt- oder Quellseiten).
- produkt_ref: MINDESTENS 4 der 12 Einträge müssen ein konkretes Produkt bzw.
  eine konkrete Leistung bespielen. Trage dort den Namen EXAKT so ein, wie er in
  <ci_profil> unter produkte[].name steht. Bevorzuge dabei Produkte, die im
  Katalog eigene Bilder mitbringen (produkte[].bilder nicht leer) — für die gibt
  es echtes Bildmaterial statt eines generierten Motivs. Für alle übrigen
  Einträge produkt_ref auf "" setzen.
  Gibt es weniger als 4 Produkte im Katalog, nimm so viele wie vorhanden.`;

  const content = `<ci_profil>
${JSON.stringify(compactProfile(profile), null, 2)}
</ci_profil>

<marketing_input>
${JSON.stringify(input, null, 2)}
</marketing_input>

<social_praesenz>
${JSON.stringify(social, null, 2)}
</social_praesenz>

Erstelle strategy und content_plan.`;

  return structuredCall({ system, content, schema: subSchema(["strategy", "content_plan"]), maxTokens: GENERATE_MAX_TOKENS.strategyAndPlan });
}

async function generatePosts(profile, input, strategy, contentPlan, bildKatalog) {
  const system = `${SYSTEM_BASE}

Aufgabe: Erstelle genau 12 Social-Media-Posts als "social_posts" — EXAKT einen
je Eintrag aus <contentplan> (12 Einträge). Übernimm aus dem jeweiligen Plan-
Eintrag unverändert: date, platform, pillar_id und das Thema (topic → als
inhaltliche Grundlage). Baue daraus den vollständigen Post (headline, body, cta,
hashtags, visual). Reihenfolge der Posts wie im Contentplan (nach date).

IDs nach Kanal fortlaufend: linkedin-01..04, instagram-01..04, facebook-01..04
(insgesamt 4 je Kanal, passend zum Contentplan).

Plattform-Profile (nicht nur Längenvarianten!):
- LinkedIn: klare fachliche These aus Unternehmensperspektive, konkreter
  Mehrwert für Entscheider, 600–900 Zeichen Body, 2–4 zurückhaltende Hashtags.
- Instagram: starke Bildidee zuerst, kürzere emotionale oder visuelle
  Einstiege, 300–600 Zeichen, 4–8 Hashtags.
- Facebook: zugänglich und verständlich, gemeinschaftliche oder regionale
  Anknüpfung, 300–700 Zeichen, 0–3 Hashtags.

visual.betonung — der inhaltliche Schwerpunkt des Motivs. Danach wählt das
Designsystem anschließend Vorlage/Layout aus, du wählst sie NICHT selbst:
- "bild"    : lebt von einem konkreten Foto (Team, Fertigung, Produkt, Standort).
- "zahl"    : eine belegte Kennzahl oder Jahreszahl trägt die Aussage.
- "zitat"   : Haltung, Anspruch oder Kernbotschaft als zitierbarer Satz.
- "aussage" : sachliche Fachaussage ohne Bild- oder Zahlenanker.
Über die 12 Posts muss jeder der vier Werte mindestens einmal vorkommen.

Weitere Regeln:
- date, platform, pillar_id, produkt_ref jedes Posts stimmen exakt mit seinem Contentplan-Eintrag überein.
- Ein Post mit gesetztem produkt_ref bespielt dieses Produkt konkret: Nutzen,
  Anwendung, Eigenschaften. Keine allgemeine Firmenaussage mit angehängtem
  Produktnamen.
- Kein Post ist eine Kopie eines anderen Posts (auch nicht plattformübergreifend).
- pillar_id nur aus den ids der Strategie-Pillars.
- visual.headline: max. 8 Wörter (wird groß gerendert), visual.subline: max. 15 Wörter.
- visual.asset_path: NUR ein Pfad aus <bild_katalog> mit brauchbar=true, oder
  null. Der Katalog beschreibt je Bild, was darauf zu sehen ist (motiv) und wozu
  es passt (eignung) — wähle danach, nicht nach dem Dateinamen. Wähle für
  möglichst viele Posts ein inhaltlich passendes Bild, verwende KEIN Bild
  doppelt, und nimm NIE ein Bild mit brauchbar=false.
  Lieber null als ein Bild, dessen Bezug du nicht begründen kannst.
- visual.bild_begruendung: ein Satz, warum genau dieses Bild zu genau dieser
  Aussage passt — bei asset_path=null ein leerer String. Keine Floskeln:
  benenne den konkreten Bezug zwischen Motiv und Headline.
- source_refs: URLs der Seiten/Produkte, auf denen der Inhalt basiert.
- risk_flags: z.B. "regulierte_branche" oder "aussage_pruefen", wenn zutreffend, sonst leer.
- Tonalität: ${input.guardrails.tone.join(", ") || "professionell, klar"}. Anrede gemäß Profil. ${input.guardrails.claims_policy}`;

  const content = `<ci_profil>
${JSON.stringify(compactProfile(profile), null, 2)}
</ci_profil>

<marketing_input>
${JSON.stringify({ company: input.company, facts: input.facts, guardrails: input.guardrails, channel_scores: input.channel_scores }, null, 2)}
</marketing_input>

<strategie>
${JSON.stringify(strategy, null, 2)}
</strategie>

<contentplan>
${JSON.stringify(contentPlan, null, 2)}
</contentplan>

<bild_katalog>
${JSON.stringify(bildKatalog, null, 2)}
</bild_katalog>

Erstelle die 12 social_posts — genau einen je Contentplan-Eintrag.`;

  return structuredCall({ system, content, schema: postsRequestSchema(), maxTokens: GENERATE_MAX_TOKENS.posts });
}

/** Audit-Sicht für den Prompt: Scorecard komplett, dazu die 10 auffälligsten Seiten. */
function compactAudit(audit) {
  const pages = audit.pages
    .filter((p) => p.verfuegbar)
    .map((p) => ({
      url: p.url,
      title: p.title,
      meta_description_vorhanden: Boolean(p.meta_description),
      h1_count: p.h1_count,
      bilder_ohne_alt: p.images_total - p.images_with_alt,
      jsonld_types: p.jsonld_types,
    }));
  const issues = (p) =>
    (p.title ? 0 : 1) + (p.meta_description_vorhanden ? 0 : 1) + (p.h1_count === 1 ? 0 : 1) +
    (p.bilder_ohne_alt > 0 ? 1 : 0) + (p.jsonld_types.length ? 0 : 1);
  return { scorecard: audit.scorecard, seiten: pages.sort((a, b) => issues(b) - issues(a)).slice(0, 10) };
}

async function generateSeoAndFlyer(profile, input, audit, strategy) {
  const system = `${SYSTEM_BASE}

Aufgabe: Erstelle "seo" (SEO/GEO-Einordnung mit Empfehlungen) und "flyer"
(Texte für einen A4-Werbeflyer).

Regeln für seo:
- GEO = Generative Engine Optimization: Sichtbarkeit in KI-Antworten
  (ChatGPT, Perplexity, Google AI Overviews). Erkläre GEO-Empfehlungen so,
  dass ein Nicht-Techniker den Nutzen versteht.
- "summary": 2-3 Sätze Gesamteinordnung auf Basis der Scorecard — was ist
  solide, wo liegt das größte Potenzial.
- "recommendations": 3 bis 5 Empfehlungen, priorisiert (hoch/mittel/niedrig).
  Jede Empfehlung basiert AUSSCHLIESSLICH auf Befunden aus <seo_audit>;
  "based_on" enthält NUR dort vorhandene Check-Ids. Checks mit Status "ok"
  sind keine Empfehlungsgrundlage.
- KEINE erfundenen Kennzahlen, keine Traffic-, Ranking- oder Umsatzversprechen.
  Beschreibe, WAS zu tun ist und WARUM es hilft — nicht, was es bringt in Zahlen.

Regeln für flyer:
- Nur Umformulierung belegter Inhalte aus <ci_profil> (usps, produkte,
  kurzbeschreibung) und facts. Keine neuen Zahlen, Zertifikate oder Superlative.
- "headline": max. 8 Wörter, prägnant, keine Werbefloskel-Häufung.
- "usps": GENAU 3 Einträge — title kurz (2-5 Wörter), text 1-2 Sätze.
- "cta": eine konkrete Handlungsaufforderung (Kontakt, Beratung, Website).
- "card_tagline": 2-5 Wörter für die Visitenkarten-Rückseite — die Essenz der
  Marke als kurzer Claim (Basis: claim_slogan, kernbotschaften, Tonalität).
  Kein Punkt-Feuerwerk, keine Anführungszeichen, wird groß gerendert.
- Tonalität: ${input.guardrails.tone.join(", ") || "professionell, klar"}. ${input.guardrails.claims_policy}`;

  const content = `<ci_profil>
${JSON.stringify(compactProfile(profile), null, 2)}
</ci_profil>

<marketing_input>
${JSON.stringify({ company: input.company, facts: input.facts, guardrails: input.guardrails }, null, 2)}
</marketing_input>

<seo_audit>
${JSON.stringify(compactAudit(audit), null, 2)}
</seo_audit>

<strategie>
${JSON.stringify(strategy, null, 2)}
</strategie>

Erstelle seo und flyer.`;

  return structuredCall({ system, content, schema: seoFlyerRequestSchema(), maxTokens: GENERATE_MAX_TOKENS.seoAndFlyer });
}

/**
 * Social-Präsenz aus dem Profil. Der Crawl erkennt ausschließlich Profile, die
 * von der Website aus VERLINKT sind (lib/social-links.js).
 *
 * Die Formulierung ist deshalb bewusst eng: "nicht verlinkt" statt "nicht
 * vorhanden". Ein Unternehmen kann ein LinkedIn-Profil betreiben, ohne es im
 * Footer zu verlinken — die Behauptung "Sie haben kein Profil" wäre dann falsch
 * und steht in einem Dokument, das dem Geschäftsführer vorgelegt wird.
 */
export function detectSocialPresence(profile) {
  const social = profile.firma?.kontakt?.social ?? {};
  const profiles = Object.fromEntries(Object.entries(social).filter(([, url]) => url));
  const found = Object.keys(profiles);
  const noneFound = found.length === 0;
  return {
    profiles,
    none_found: noneFound,
    finding: noneFound
      ? "Von der Website aus ist kein Social-Media-Profil verlinkt (geprüft: LinkedIn, Instagram, Facebook, YouTube, Xing, TikTok). Ob Profile bestehen, die nicht verlinkt sind, wurde nicht geprüft."
      : `Von der Website aus verlinkte Profile: ${found.join(", ")}.`,
  };
}

/** Regel für alle Prompts, die den Social-Befund verarbeiten. */
const SOCIAL_RULE = `Zur Social-Präsenz: Der Befund in <social_praesenz> sagt aus, was von der
Website aus VERLINKT ist — nicht, was existiert. Formuliere entsprechend
("nicht verlinkt", "von der Website aus nicht auffindbar") und behaupte
NIEMALS, das Unternehmen habe keine Profile oder sei auf keiner Plattform
aktiv. Sind Profile verlinkt, ist die Lücke nicht die Existenz, sondern die
Bespielung — formuliere dann entsprechend vorsichtig.`;

const pitchRequestSchema = () => subSchema(["pitch"]);

async function generatePitch(profile, input, audit, strategy) {
  const social = detectSocialPresence(profile);
  const system = `${SYSTEM_BASE}

Aufgabe: Erstelle "pitch" — die Inhalte für ein Pitch-Deck, mit dem die
Marketing-Agentur Immersive Markets dem Unternehmen dieses Konzept
präsentiert. Perspektive: Die Agentur spricht ÜBER den Kunden und MIT dem
Kunden ("Sie"-Anrede). Sprache: prägnant, direkt, keine Floskeln.

Grounding-Regeln:
- SWOT strengths: NUR aus facts, belege, usps, produkte — jede Stärke muss
  sich auf Website-Inhalte zurückführen lassen.
- SWOT weaknesses und audit_observations: NUR aus <seo_audit> und
  <social_praesenz>. KEINE erfundenen internen Schwächen (Budget, Personal,
  Prozesse — davon wissen wir nichts).
- SWOT opportunities/threats: Markt-Hypothesen erlaubt, aber als solche
  formuliert ("kann", "Potenzial", "Risiko, dass") — keine Zahlen.
${SOCIAL_RULE}
- goals[].kpis: AUSSCHLIESSLICH Kennzahlen-NAMEN (z.B. "Follower-Wachstum",
  "Profilbesuche"), NIEMALS Zielwerte, Prozentzahlen oder Ist-Daten.
- audit_observations: genau 4, je eine pro area (marktposition, kanaele,
  social_media, content); badge 1-2 Wörter in Versalien-tauglicher Form
  (z.B. "SOLIDE", "LÜCKE", "AUSBAUFÄHIG").
- audit_conclusion.highlight und summary.closing.highlight müssen WÖRTLICH
  im jeweiligen text vorkommen (werden farblich hervorgehoben).
- channel_matrix: je Kanal aus channel_scores/Strategie ableiten; kpi ist
  ein Kennzahlen-Name.

Pflicht-Stückzahlen (Foliengrid ist fix, exakt einhalten):
- swot: JEDER Quadrant (strengths, weaknesses, opportunities, threats)
  GENAU 3 bis 4 Einträge. Wenn die Faktenlage dünn ist, formuliere
  zusätzliche Markt-Hypothesen als solche — niemals weniger als 3.
- goals: GENAU 4, je GENAU 2-3 kpis.
- channel_story.adaptations: GENAU 3, je eine pro Kanal.
- channel_matrix: GENAU 3 Einträge (linkedin, instagram, facebook).
- summary.recommendations: GENAU 4.

Längen (fixes 16:9-Folienlayout, NICHT überschreiten):
- swot-Einträge: max. 12 Wörter. audit_observations.finding: max. 25 Wörter.
- goals.description: max. 20 Wörter. summary.recommendations.text: max. 25 Wörter.
- channel_story.text: max. 45 Wörter, adaptations.text: max. 20 Wörter.
- cover_subtitle: max. 20 Wörter. closing.text: max. 12 Wörter.`;

  const content = `<ci_profil>
${JSON.stringify(compactProfile(profile), null, 2)}
</ci_profil>

<marketing_input>
${JSON.stringify({ company: input.company, facts: input.facts, guardrails: input.guardrails, channel_scores: input.channel_scores }, null, 2)}
</marketing_input>

<strategie>
${JSON.stringify(strategy, null, 2)}
</strategie>

<seo_audit>
${JSON.stringify(compactAudit(audit), null, 2)}
</seo_audit>

<social_praesenz>
${JSON.stringify(social, null, 2)}
</social_praesenz>

Erstelle pitch.`;

  return structuredCall({ system, content, schema: pitchRequestSchema(), maxTokens: GENERATE_MAX_TOKENS.pitch });
}

// ── Offline-Testmodus (deterministisch, klar markiert) ──────────────────

function offlinePackage(profile, input, audit) {
  const company = input.company.short_name;
  const products = asArray(profile.produkte);
  const prod = (i) => {
    const p = products.length ? products[i % products.length] : null;
    return p
      ? { name: p.name, desc: firstSentence(p.kurzbeschreibung || "", 180), benefit: p.nutzenversprechen || "", url: p.url }
      : { name: "Leistungen", desc: input.company.description, benefit: "", url: input.company.website || null };
  };
  const messages = asArray(profile.verbal_identity?.kernbotschaften);
  const home = input.company.website;
  const hero = input.asset_selection.hero_image;

  const strategy = {
    executive_summary: `[OFFLINE-TESTMODUS] Deterministisches Testpaket für ${company} — für Entwicklungs- und Rendering-Tests, nicht zur Auslieferung an Leads.`,
    primary_goal: input.inferences.find((s) => s.id === "primary_marketing_goal")?.value
      || "Vertrauen aufbauen und qualifizierte Anfragen vorbereiten.",
    secondary_goals: ["Fachautorität sichtbar machen", "Website-Inhalte für Social Media zweitverwerten"],
    audience_hypotheses: [input.company.target_group, "Entscheider mit konkretem Informations- oder Projektbedarf"],
    recommended_channels: input.channel_scores.map((cs, i) => ({
      channel: cs.channel, priority: i + 1, role: cs.role, cadence_per_week: i === 0 ? 1.5 : 0.75,
    })),
    content_pillars: input.content_pillars.map((p) => ({
      id: p.id, name: p.name, purpose: p.rationale,
      example_topics: [prod(0).name, prod(1).name],
    })),
    conversion_path: ["Relevanten Inhalt ausspielen", "Zur Leistungs- oder Kontaktseite führen", "Unverbindliche Anfrage anbieten"],
    assumptions: [...input.inferences, ...input.defaults].map((s) => s.value),
  };

  const start = nextMonday();
  const slots = [
    [0, "linkedin", "expertise"], [2, "instagram", "people"], [4, "facebook", "trust"],
    [7, "linkedin", "services"], [9, "instagram", "proof"], [11, "facebook", "people"],
    [14, "linkedin", "trust"], [16, "instagram", "services"], [18, "facebook", "expertise"],
    [21, "linkedin", "proof"], [23, "instagram", "trust"], [25, "facebook", "services"],
  ];
  const content_plan = slots.map(([offset, platform, pillar], i) => {
    const p = prod(i);
    return {
      id: `plan-${String(i + 1).padStart(2, "0")}`,
      date: isoDate(addDays(start, offset)),
      platform,
      pillar_id: pillar,
      // prod() fällt ohne Katalog auf den Platzhalter "Leistungen" zurück —
      // der ist kein Produkt und darf keine Produktbindung vortäuschen.
      produkt_ref: products.length ? p.name : "",
      objective: "Vertrauensaufbau",
      format: platform === "instagram" ? "Single Image" : "Beitrag mit Visual",
      topic: p.name,
      core_message: p.benefit || p.desc || messages[i % Math.max(messages.length, 1)] || input.company.description,
      cta: "Mehr erfahren",
      source_refs: [p.url || home].filter(Boolean),
      status: "needs_review",
    };
  });

  // Ein Post je Contentplan-Eintrag (12), date/platform/pillar übernommen —
  // exakt der Vertrag des KI-Pfads. IDs je Kanal fortlaufend.
  const betonungen = ["bild", "aussage", "zahl", "zitat"];
  const perChannelCount = { linkedin: 0, instagram: 0, facebook: 0 };
  const social_posts = content_plan.map((entry, i) => {
    const p = prod(i);
    const n = ++perChannelCount[entry.platform];
    return {
      id: `${entry.platform}-${String(n).padStart(2, "0")}`,
      date: entry.date,
      platform: entry.platform,
      pillar_id: entry.pillar_id,
      produkt_ref: entry.produkt_ref,
      headline: `${p.name} im Überblick`,
      body: `[OFFLINE-TESTTEXT] ${p.desc || input.company.description}`,
      cta: "Mehr erfahren.",
      hashtags: entry.platform === "instagram" ? ["#Einblick", "#Team", "#Qualitaet"] : ["#B2B", "#Fachwissen"],
      visual: {
        betonung: betonungen[i % betonungen.length],
        // template/layout/colorway setzen assignLayouts()+assignTemplates() unten — wie im KI-Pfad.
        headline: p.name,
        subline: firstSentence(p.benefit || p.desc || "", 90) || company,
        // Nur zwei gesetzte Picks: testet den Honor-Pick- UND den Rotate-Fill-Zweig.
        asset_path: i === 0 || i === 4 ? hero : null,
        // Begründung nur beim ersten: so laufen im Offline-Test beide Zweige
        // der Begründungs-Zählung (begründeter Pick vs. Pick ohne Begründung).
        bild_begruendung: i === 0 && hero ? "[OFFLINE-TESTTEXT] Motiv zeigt den Leistungsbereich der Headline." : "",
      },
      source_refs: [p.url || home].filter(Boolean),
      risk_flags: ["offline_testmodus"],
      status: "needs_review",
    };
  });

  // SEO: Empfehlungen aus den echten Audit-Befunden, Texte fest — testet den
  // vollen Render-Pfad inkl. minItems ohne API. Auffüllen aus "ok"-Checks,
  // falls die Site weniger als 3 offene Befunde hat.
  const prioritaeten = ["hoch", "mittel", "niedrig"];
  const auffaellig = audit.scorecard.filter((c) => c.status !== "ok");
  const basis = [...auffaellig, ...audit.scorecard.filter((c) => c.status === "ok")].slice(0, 3);
  const seo = {
    summary: `[OFFLINE-TESTMODUS] Deterministische Einordnung: ${auffaellig.length} von ${audit.scorecard.length} Checks zeigen Verbesserungspotenzial.`,
    recommendations: basis.map((check, i) => ({
      id: `seo-rec-${i + 1}`,
      priority: prioritaeten[Math.min(i, 2)],
      category: ["schema-org", "faq-inhalte"].includes(check.id) ? "geo" : "seo",
      title: `[OFFLINE-TESTTEXT] ${check.label} verbessern`,
      description: `[OFFLINE-TESTTEXT] Befund: ${check.details}`,
      based_on: [check.id],
    })),
  };

  const flyer = {
    headline: profile.firma?.claim_slogan || company,
    subline: `[OFFLINE-TESTTEXT] ${firstSentence(input.company.description, 120) || company}`,
    usps: [0, 1, 2].map((i) => {
      const usp = asArray(profile.firma?.usps)[i];
      return {
        title: usp ? firstSentence(usp, 40) : prod(i).name,
        text: `[OFFLINE-TESTTEXT] ${usp || prod(i).desc || input.company.description}`,
      };
    }),
    cta: "Jetzt Kontakt aufnehmen.",
    card_tagline: "[OFFLINE] Kompetenz sichtbar machen.",
  };

  // Pitch-Fixture aus echten Inputs — testet das komplette Deck-Rendering
  // (SWOT-Karten, Matrix, Signal-Blöcke) ohne API.
  const social = detectSocialPresence(profile);
  const nichtOk = audit.scorecard.filter((c) => c.status !== "ok").map((c) => c.label);
  const swotPad = (arr, fallbacks) => {
    const items = arr.slice(0, 4);
    for (const f of fallbacks) { if (items.length >= 3) break; items.push(f); }
    return items;
  };
  const usps = asArray(profile.firma?.usps).map((u) => `[OFFLINE-TESTTEXT] ${firstSentence(u, 60)}`);
  const pitch = {
    cover_subtitle: `[OFFLINE-TESTTEXT] Ein Social-Media- und Content-Konzept für ${company}.`,
    audit_observations: [
      { area: "marktposition", finding: `[OFFLINE-TESTTEXT] ${firstSentence(input.company.description, 100) || company}`, badge: "SOLIDE" },
      { area: "kanaele", finding: `[OFFLINE-TESTTEXT] Primärkanal laut Scoring: ${input.channel_scores[0].channel}.`, badge: "POTENZIAL" },
      { area: "social_media", finding: `[OFFLINE-TESTTEXT] ${social.finding}`, badge: social.none_found ? "LÜCKE" : "VORHANDEN" },
      { area: "content", finding: `[OFFLINE-TESTTEXT] ${nichtOk.length} von ${audit.scorecard.length} Audit-Checks zeigen Verbesserungspotenzial.`, badge: nichtOk.length ? "AUSBAUFÄHIG" : "SOLIDE" },
    ],
    audit_conclusion: {
      text: "[OFFLINE-TESTTEXT] Die Lücke ist nicht Können, sondern Sichtbarkeit.",
      highlight: "Sichtbarkeit",
    },
    swot: {
      strengths: swotPad(usps, ["[OFFLINE-TESTTEXT] Etabliertes Leistungsangebot", "[OFFLINE-TESTTEXT] Klare Zielgruppe", "[OFFLINE-TESTTEXT] Fachliche Substanz"]),
      weaknesses: swotPad(nichtOk.map((l) => `[OFFLINE-TESTTEXT] ${l} verbesserungswürdig`), ["[OFFLINE-TESTTEXT] Social-Präsenz kaum auffindbar", "[OFFLINE-TESTTEXT] Wenig Antwortformate für KI-Suchen", "[OFFLINE-TESTTEXT] Content-Frequenz unklar"]),
      opportunities: ["[OFFLINE-TESTTEXT] Sichtbarkeit bei Entscheidern kann wachsen", "[OFFLINE-TESTTEXT] Potenzial für Arbeitgebermarke", "[OFFLINE-TESTTEXT] KI-Suchen als neuer Kanal"],
      threats: ["[OFFLINE-TESTTEXT] Risiko, dass Wettbewerber sichtbarer werden", "[OFFLINE-TESTTEXT] Fachkräftemangel erschwert Recruiting", "[OFFLINE-TESTTEXT] Plattform-Algorithmen ändern sich"],
    },
    goals: [
      { title: "[OFFLINE] Sichtbarkeit", description: "[OFFLINE-TESTTEXT] Präsenz auf dem Leitkanal aufbauen.", kpis: ["Follower-Wachstum", "Impressionen"] },
      { title: "[OFFLINE] Vertrauen", description: "[OFFLINE-TESTTEXT] Fachautorität über Inhalte belegen.", kpis: ["Interaktionsrate", "Verweildauer"] },
      { title: "[OFFLINE] Anfragen", description: "[OFFLINE-TESTTEXT] Qualifizierte Kontakte vorbereiten.", kpis: ["Profilbesuche", "Website-Klicks"] },
      { title: "[OFFLINE] Arbeitgebermarke", description: "[OFFLINE-TESTTEXT] Team und Kultur zeigen.", kpis: ["Bewerbungsbezogene Zugriffe", "Beitragsreichweite"] },
    ],
    channel_story: {
      title: "[OFFLINE-TESTTEXT] Ein Inhalt, drei Kanäle",
      text: "[OFFLINE-TESTTEXT] Jedes Thema wird einmal erarbeitet und je Kanal neu zugeschnitten statt kopiert.",
      adaptations: ["linkedin", "instagram", "facebook"].map((channel) => ({
        channel,
        format_label: channel === "linkedin" ? "Fachbeitrag" : channel === "instagram" ? "Visual Story" : "Community-Post",
        text: `[OFFLINE-TESTTEXT] Zuschnitt für ${channel} gemäß Kanalrolle.`,
      })),
    },
    channel_matrix: input.channel_scores.slice(0, 3).map((cs) => ({
      channel: cs.channel,
      audience: `[OFFLINE-TESTTEXT] ${input.company.target_group}`,
      goal: `[OFFLINE-TESTTEXT] ${cs.role}`,
      formats: "[OFFLINE-TESTTEXT] Beitrag mit Visual",
      cta: "Mehr erfahren",
      kpi: "Interaktionsrate",
    })),
    summary: {
      recommendations: [
        { title: "[OFFLINE] Leitkanal starten", text: `[OFFLINE-TESTTEXT] Mit ${input.channel_scores[0].channel} beginnen.` },
        { title: "[OFFLINE] Contentplan umsetzen", text: "[OFFLINE-TESTTEXT] Die ersten 4 Wochen wie geplant ausspielen." },
        { title: "[OFFLINE] SEO-Basis heben", text: "[OFFLINE-TESTTEXT] Die Audit-Befunde priorisiert abarbeiten." },
        { title: "[OFFLINE] Wirkung messen", text: "[OFFLINE-TESTTEXT] Kennzahlen monatlich gemeinsam prüfen." },
      ],
      closing: { text: "[OFFLINE-TESTTEXT] Nicht lauter. Nur sichtbar.", highlight: "sichtbar" },
    },
  };

  return { strategy, content_plan, social_posts, seo, flyer, pitch };
}

// ── Deterministische Bausteine ───────────────────────────────────────────

const roleRank = (person) => {
  const rank = ROLE_RANK.findIndex((re) => re.test(person.role || ""));
  return rank === -1 ? ROLE_RANK.length : rank;
};

/** Dubletten raus, Führungsebene zuerst, dann auf MAX_BUSINESS_CARDS kappen. */
function selectCardPeople(people) {
  const seen = new Set();
  const unique = people.filter((person) => {
    const key = (person.name || "").trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // sort ist stabil, daher bleibt die Fundreihenfolge innerhalb eines Rangs erhalten.
  return unique.sort((a, b) => roleRank(a) - roleRank(b)).slice(0, MAX_BUSINESS_CARDS);
}

function buildBusinessCards(input) {
  const people = input.people.length
    ? selectCardPeople(input.people)
    : [{ name: "Geschäftsführung", role: "Geschäftsführung", email: null, telefon: null }];
  return people.map((person, index) => ({
    id: `business-card-${slugify(person.name)}-${index + 1}`,
    person_name: person.name,
    role: person.role || "Geschäftsführung",
    company_name: input.company.name,
    email: person.email ?? input.company.contact.email,
    phone: person.telefon ?? input.company.contact.phone,
    address: input.company.contact.address,
    website: input.company.website,
    template: "minimal-brand-v1",
    qr_target: input.company.website,
    requires_confirmation: true,
  }));
}

/** SEO-Sektion: LLM liefert summary + recommendations, die Scorecard kommt 1:1 aus dem Audit. */
function buildSeo(llmSeo, audit) {
  return {
    summary: llmSeo.summary,
    checks: audit.scorecard,
    recommendations: llmSeo.recommendations,
  };
}

/** Flyer: LLM-Texte plus deterministischer Kontaktblock — nichts davon darf das Modell setzen. */
function buildFlyer(llmFlyer, input) {
  return {
    headline: llmFlyer.headline,
    subline: llmFlyer.subline,
    usps: llmFlyer.usps,
    cta: llmFlyer.cta,
    card_tagline: llmFlyer.card_tagline,
    contact: {
      company_name: input.company.name,
      email: input.company.contact.email,
      phone: input.company.contact.phone,
      address: input.company.contact.address,
      website: input.company.website,
    },
    qr_target: input.company.website,
    template: "flyer-a4-v1",
  };
}

/** Briefbogen/Rechnung: rein wörtliche Impressumsdaten, kein LLM. */
function buildStationery(input) {
  // ?? {}-Guard: marketing-input.json von vor der legal-Erweiterung.
  const legal = input.company.legal ?? {};
  return {
    company_name: input.company.name,
    website: input.company.website,
    contact: {
      email: input.company.contact.email,
      phone: input.company.contact.phone,
      address: input.company.contact.address,
    },
    legal: {
      ust_id: legal.ust_id ?? null,
      handelsregister: legal.handelsregister ?? null,
      registergericht: legal.registergericht ?? null,
    },
    template: "stationery-a4-v1",
  };
}

function buildQa(input, profile, parts, layoutStats, audit, { offline = false } = {}) {
  const posts = parts.social_posts;
  const checks = [];
  const check = (name, passed, details) => checks.push({ name, passed, details });

  check("Zwölf Social Posts vorhanden", posts.length === 12, `${posts.length} Posts erzeugt.`);

  const perChannel = ["linkedin", "instagram", "facebook"].map(
    (ch) => posts.filter((p) => p.platform === ch).length
  );
  check("Je Kanal vier Posts", perChannel.every((n) => n === 4), `linkedin/instagram/facebook: ${perChannel.join("/")}`);

  // Jeder Post sitzt auf einem geplanten Termin (Kalender-Vertrag): passendes
  // Contentplan-Datum + Kanal. So bleiben Plan und Creatives deckungsgleich.
  const planSlots = new Set(parts.content_plan.map((e) => `${e.date}|${e.platform}`));
  const offPlan = posts.filter((p) => !planSlots.has(`${p.date}|${p.platform}`));
  check(
    "Posts liegen auf Contentplan-Terminen",
    offPlan.length === 0,
    offPlan.length ? `${offPlan.length} Post(s) ohne passenden Plan-Eintrag (date/platform).` : "Alle Posts an Plan-Terminen."
  );

  const pillarIds = new Set([
    ...parts.strategy.content_pillars.map((p) => p.id),
    ...input.content_pillars.map((p) => p.id),
  ]);
  const badPillars = [...posts, ...parts.content_plan].filter((item) => !pillarIds.has(item.pillar_id));
  check(
    "Alle pillar_ids bekannt",
    badPillars.length === 0,
    badPillars.length ? `Unbekannte pillar_ids: ${[...new Set(badPillars.map((b) => b.pillar_id))].join(", ")}` : "Alle Referenzen aufgelöst."
  );

  const knownContacts = new Set(
    [
      input.company.contact.email,
      input.company.contact.phone,
      ...input.people.flatMap((p) => [p.email, p.telefon]),
    ].filter(Boolean)
  );
  const textBlob = JSON.stringify([parts.strategy, parts.content_plan, posts, parts.seo, parts.flyer]);
  const emails = [...textBlob.matchAll(/[\w.+-]+@[\w-]+\.[\w.]{2,}/g)].map((m) => m[0]);
  const unknownEmails = [...new Set(emails.filter((e) => !knownContacts.has(e)))];
  check(
    "Keine konstruierten E-Mail-Adressen",
    unknownEmails.length === 0,
    unknownEmails.length ? `Nicht im Profil belegt: ${unknownEmails.join(", ")}` : "Nur belegte Kontaktdaten verwendet."
  );

  const withoutRefs = posts.filter((p) => p.source_refs.length === 0).length;
  check(
    "Posts mit Quellenreferenz",
    withoutRefs === 0,
    withoutRefs ? `${withoutRefs} Post(s) ohne source_refs.` : "Alle Posts referenzieren Quellen."
  );

  const bilderPfade = new Set(
    asArray(profile.assets?.bilder).map((b) => (typeof b === "string" ? b : b.pfad))
  );
  const badAssets = posts.filter((p) => p.visual.asset_path && !bilderPfade.has(p.visual.asset_path));
  check(
    "Bildpfade existieren im Asset-Pool",
    badAssets.length === 0,
    badAssets.length ? `${badAssets.length} Post(s) mit unbekanntem asset_path (Renderer nutzt Fallback).` : "Alle Bildpfade aufgelöst."
  );

  // Kein Motiv darf wie ein anderes aussehen — das ist die eigentliche Zusage.
  const paare = new Set(posts.map((p) => `${p.visual.layout}/${p.visual.colorway}`));
  check(
    "Jedes Motiv optisch eigenständig",
    paare.size === posts.length,
    `${paare.size} verschiedene (Layout, Colorway)-Kombinationen bei ${posts.length} Posts.`
  );

  const archetypen = new Set(posts.map((p) => p.visual.layout));
  const erwartet = expectedLayoutCount(layoutStats.poolSize, posts.length, layoutStats.kiMotive ?? 0);
  check(
    "Archetypen-Vielfalt zur Bildlage passend",
    archetypen.size >= erwartet,
    `${archetypen.size} Archetypen bei ${layoutStats.poolSize} nutzbaren Bildern (erwartet: ${erwartet}).`
  );

  const genutzteBilder = posts.map((p) => p.visual.asset_path).filter(Boolean);
  check(
    "Kein Bild doppelt verwendet",
    new Set(genutzteBilder).size === genutzteBilder.length,
    `${genutzteBilder.length} Motive mit Bild, ${new Set(genutzteBilder).size} verschiedene Bilder.`
  );

  // Bildwahl mit inhaltlicher Begründung ist der Unterschied zwischen
  // „automatisiert" und „gestaltet". Mindestens ein Viertel der Motive mit Bild
  // muss begründet sein — darunter ist es faktisch wieder reine Rotation.
  const mitBegruendung = posts.filter((p) => String(p.visual.bild_begruendung ?? "").trim()).length;
  const mindestens = Math.min(3, layoutStats.imageSlots);
  // Im Offline-Testmodus gibt es per Konstruktion keine inhaltliche Bildwahl —
  // dort wäre der Check garantiertes Rauschen statt Signal.
  check(
    "Bildwahl inhaltlich begründet",
    offline || layoutStats.imageSlots === 0 || mitBegruendung >= mindestens,
    offline
      ? `Offline-Testmodus — keine inhaltliche Bildwahl möglich (${mitBegruendung} Begründung(en) aus der Testvorlage).`
      : layoutStats.imageSlots === 0
        ? "Kein nutzbares Bild im Pool — alle Motive typografisch."
        : `${mitBegruendung} von ${layoutStats.imageSlots} Motiv(en) mit Bild inhaltlich begründet (mindestens ${mindestens} erwartet).`
  );

  // Das Logo steckt in JEDEM Auslieferungsstück. Wurde es nur über die letzte
  // Stufe gewählt (erstes Asset in DOM-Reihenfolge), ist es mit hoher
  // Wahrscheinlichkeit ein Header-Icon — das muss auffallen, nicht durchrutschen.
  const logoQuelle = input.asset_selection.logo_source ?? "unbekannt";
  const logoEintrag = asArray(profile.assets?.logo)
    .map((l) => (typeof l === "string" ? { pfad: l } : l))
    .find((l) => l?.pfad === input.asset_selection.logo);
  const logoMasse = logoEintrag?.breite && logoEintrag?.hoehe ? ` (${logoEintrag.breite}×${logoEintrag.hoehe})` : "";
  check(
    "Logo aufgelöst",
    LOGO_GRUENDE_BELASTBAR.has(logoQuelle),
    logoQuelle === "kein_logo"
      ? "Kein Logo-Asset im Profil — Motive und Druckstücke rendern die Wortmarke als Text."
      : `${input.asset_selection.logo}${logoMasse} — Auswahl über ${logoQuelle}.` +
        (LOGO_GRUENDE_BELASTBAR.has(logoQuelle) ? "" : " Nur Fallback: vermutlich ein Header-Icon statt der Wortmarke, bitte prüfen.")
  );

  // Grounding-Vertrag von Call C: jede Empfehlung muss auf echten Audit-Checks fußen.
  const scorecardIds = new Set(audit.scorecard.map((c) => c.id));
  const badRefs = asArray(parts.seo?.recommendations).flatMap((r) => r.based_on.filter((id) => !scorecardIds.has(id)));
  check(
    "SEO-Empfehlungen referenzieren Audit-Checks",
    badRefs.length === 0,
    badRefs.length ? `Unbekannte Check-Ids: ${[...new Set(badRefs)].join(", ")}` : "Alle based_on-Referenzen aufgelöst."
  );

  check(
    "Flyer hat genau 3 USPs",
    asArray(parts.flyer?.usps).length === 3,
    `${asArray(parts.flyer?.usps).length} USP(s) geliefert.`
  );

  const taglineWords = (parts.flyer?.card_tagline || "")
    .replace(/^\[OFFLINE\]\s*/, "")
    .split(/\s+/)
    .filter(Boolean).length;
  check(
    "Visitenkarten-Tagline 2-5 Wörter",
    taglineWords >= 2 && taglineWords <= 5,
    `${taglineWords} Wörter: "${parts.flyer?.card_tagline || ""}"`
  );

  const pitch = parts.pitch;
  const highlightOk = (block) => Boolean(block?.text?.includes(block?.highlight));
  check(
    "Pitch-Highlights wörtlich im Text",
    highlightOk(pitch?.audit_conclusion) && highlightOk(pitch?.summary?.closing),
    "audit_conclusion und summary.closing geprüft (Renderer lässt Hervorhebung sonst weg)."
  );

  const kpiDigits = asArray(pitch?.goals).flatMap((g) => g.kpis).filter((k) => /\d/.test(k));
  check(
    "Keine Zahlenwerte in Ziel-KPIs",
    kpiDigits.length === 0,
    kpiDigits.length ? `Ziffern gefunden in: ${kpiDigits.join(" | ")}` : "Alle KPIs sind reine Kennzahlen-Namen."
  );

  // Produktbindung: Ziel sind 4 von 12 Posts, gedeckelt durch die Katalogtiefe.
  // Bei Echtermann waren zwölf von zwölf Posts allgemeine Firmenaussagen —
  // mit sechs Katalogeinträgen ohne Bilder war nichts anderes möglich.
  const katalogNamen = new Set(
    asArray(profile.produkte).filter((p) => p?.name).map((p) => p.name.toLowerCase())
  );
  const mitProdukt = asArray(parts.social_posts)
    .filter((p) => katalogNamen.has(String(p.produkt_ref ?? "").trim().toLowerCase()));
  const zielQuote = Math.min(4, katalogNamen.size);
  check(
    "Produktbezug im Contentplan",
    mitProdukt.length >= zielQuote,
    zielQuote === 0
      ? "Kein Produktkatalog vorhanden — Produktbindung nicht prüfbar."
      : `${mitProdukt.length} von 12 Posts an ein Katalogprodukt gebunden (Ziel: ${zielQuote}).`
  );

  const warnings = [
    "Strategische Ziele und Zielgruppenprioritäten wurden aus öffentlichen Website-Inhalten abgeleitet und müssen vom Unternehmen bestätigt werden.",
    "Alle Texte und Motive sind Entwürfe (Status needs_review) und benötigen vor Veröffentlichung eine fachliche Freigabe.",
    "Visitenkarten verwenden nur belegte Kontaktdaten; fehlende Angaben müssen manuell ergänzt werden.",
  ];
  if (input.guardrails.regulated_industry) {
    warnings.push("Regulierte Branche erkannt: Claims, Produktformulierungen und Compliance-Aussagen besonders streng prüfen.");
  }
  if (!input.people.length) {
    warnings.push("Keine Person im Impressum erkannt – Visitenkarte nur als generischer Entwurf.");
  }
  if (input.people.length > MAX_BUSINESS_CARDS) {
    warnings.push(
      `${input.people.length} Personen erkannt – Visitenkarten auf die ${MAX_BUSINESS_CARDS} relevantesten begrenzt.`
    );
  }
  // Die Warnung gilt nur noch für die Rest-Rotation. Motive mit einer
  // Begründung aus dem Bild-Katalog sind inhaltlich geprüft und tauchen hier
  // bewusst nicht mehr auf.
  if (layoutStats.rotated) {
    warnings.push(
      `Bildzuordnung für ${layoutStats.rotated} von ${layoutStats.imageSlots} Motiv(en) automatisch verteilt ` +
      "(Systemvorgabe aus dem Bildbestand, kein inhaltlicher Bezug zwischen Bild und Aussage geprüft)."
    );
  }
  const socialGap = detectSocialPresence(profile).none_found;
  const pitchBlob = JSON.stringify([pitch?.swot?.weaknesses, pitch?.audit_observations]).toLowerCase();
  if (socialGap && !pitchBlob.includes("social")) {
    warnings.push("Social-Media-Lücke erkannt, taucht aber weder in SWOT-Schwächen noch Audit-Beobachtungen auf – Pitch prüfen.");
  }
  const legal = input.company.legal ?? {};
  const missingLegal = [
    ["USt-IdNr.", legal.ust_id],
    ["Handelsregisternummer", legal.handelsregister],
    ["Registergericht", legal.registergericht],
  ].filter(([, value]) => !value).map(([label]) => label);
  if (missingLegal.length) {
    warnings.push(
      `Nicht auf der Website gefunden: ${missingLegal.join(", ")} – in Briefbogen/Rechnungsvorlage manuell ergänzen.`
    );
  }
  for (const failed of checks.filter((c) => !c.passed)) {
    warnings.push(`QA-Check fehlgeschlagen: ${failed.name} — ${failed.details}`);
  }

  // Datenlücken aus dem Crawl. Sie standen bisher nur als console.warn in
  // crawl.js — beim Echtermann-Lauf WURDE "Keine leistungen-Seite gefunden"
  // ausgegeben und ging im Scrollback unter, Minuten bevor das Ergebnis kam.
  // Ab hier tragen sie den Status.
  const datenluecken = asArray(profile.meta?.datenluecken);
  for (const luecke of datenluecken) warnings.push(`Datenlücke im Crawl: ${luecke}`);

  return {
    // "unvollstaendig" ist maschinell filterbar: ein Lauf mit fehlender
    // Produktseite oder Notauswahl darf nicht wie ein sauberer aussehen.
    status: datenluecken.length ? "unvollstaendig" : "needs_review",
    warnings,
    datenluecken,
    checks,
    // Protokoll der Pool-Kuratierung: ein leerer oder dünner Pool soll erklärbar
    // sein, ohne den Code zu lesen.
    bildpool: {
      // Zahlen zuerst — damit auf einen Blick sichtbar ist, wie viel Material
      // tatsächlich da war und wie viel davon in Posts gelandet ist.
      verfuegbar: asArray(layoutStats.pool).length,
      genutzt: layoutStats.imageSlots ?? 0,
      ki_motive: layoutStats.kiMotive ?? 0,
      nutzbar: asArray(layoutStats.pool),
      ausgeschlossen: asArray(layoutStats.ausgeschlossen),
    },
  };
}

// ── Orchestrierung ───────────────────────────────────────────────────────

export async function generateMarketingPackage(outDir, { offline = false } = {}) {
  const profile = readJson(path.join(outDir, "ci-profile.json"));
  const inputFile = path.join(outDir, "strategy", "marketing-input.json");
  const input = fs.existsSync(inputFile) ? readJson(inputFile) : await deriveMarketingInput(outDir);

  // Audit ist deterministisch: fehlt die Datei (alter derive-Stand), direkt erzeugen.
  const auditFile = path.join(outDir, "strategy", "seo-audit.json");
  let audit = readJson(auditFile, null);
  if (!audit) {
    audit = auditSite(outDir);
    writeJson(auditFile, audit);
  }

  let parts;
  let bildKatalog = [];
  if (offline) {
    console.log("▶ Erzeuge Marketingpaket im OFFLINE-Testmodus (deterministisch, ohne API)");
    parts = offlinePackage(profile, input, audit);
  } else {
    console.log(`▶ Erzeuge Marketingpaket mit ${MODEL} (Structured Outputs, 4 Calls) + Bild-Katalog mit ${FAST_MODEL}`);
    const startDate = nextMonday();
    const validateStrategyPart = compilePartValidator(subSchema(["strategy", "content_plan"]));
    const validatePostsPart = compilePartValidator(postsRequestSchema());
    const validateSeoFlyerPart = compilePartValidator(seoFlyerRequestSchema());
    const validatePitchPart = compilePartValidator(pitchRequestSchema());

    // Der Bild-Katalog hängt nur am Profil, die Strategie nur am Input —
    // beide laufen parallel, der Katalog kostet damit keine Wanduhrzeit.
    let strategyPart;
    [strategyPart, bildKatalog] = await Promise.all([
      validatedCall(
        "Strategie + Contentplan",
        () => generateStrategyAndPlan(profile, input, startDate),
        validateStrategyPart
      ),
      katalogisiereBilder(profile, outDir),
    ]);
    console.log(`  ✓ Strategie + ${strategyPart.content_plan.length} Plan-Einträge`);
    const brauchbar = bildKatalog.filter((b) => b.brauchbar).length;
    console.log(`  ✓ Bild-Katalog: ${brauchbar} von ${bildKatalog.length} Poolbildern als Motiv brauchbar`);

    // Call B, C und D brauchen alle nur die Strategie — parallel.
    const [postsPart, seoFlyerPart, pitchPart] = await Promise.all([
      validatedCall("Social Posts", () => generatePosts(profile, input, strategyPart.strategy, strategyPart.content_plan, bildKatalog), validatePostsPart),
      validatedCall(
        "SEO + Flyer",
        () => generateSeoAndFlyer(profile, input, audit, strategyPart.strategy),
        validateSeoFlyerPart
      ),
      validatedCall(
        "Pitch-Inhalte",
        () => generatePitch(profile, input, audit, strategyPart.strategy),
        validatePitchPart
      ),
    ]);
    console.log(`  ✓ ${postsPart.social_posts.length} Social Posts`);
    console.log(`  ✓ SEO-Einordnung (${seoFlyerPart.seo.recommendations.length} Empfehlungen) + Flyer-Texte`);
    console.log(`  ✓ Pitch-Inhalte (SWOT, ${pitchPart.pitch.goals.length} Ziele, Kanal-Matrix)`);

    parts = { ...strategyPart, ...postsPart, ...seoFlyerPart, ...pitchPart };
  }

  // Layout, Colorway und Bildverteilung deterministisch — in beiden Modi über
  // denselben Weg, damit --offline das echte Designsystem testet.
  // Foto-Slots über den Bildpool hinaus gibt es nur, wenn beim Rendern auch
  // wirklich ein Motiv erzeugt werden kann. Ohne Key (oder offline) bleibt es
  // bei der alten Rechnung: so viele Fotomotive wie Bilder.
  const kiSlots = !offline && hasOpenRouterKey() ? MAX_KI_MOTIVE : 0;
  // Produktbilder VOR assignLayouts: dort zählt ein gesetzter asset_path als
  // Modell-Pick (Bild-Affinität +2) und sichert dem Post einen Foto-Slot.
  const produktBilder = belegeProduktBilder(
    parts.social_posts, profile, new Set(imagePool(profile, outDir).pool)
  );
  if (produktBilder) console.log(`  ✓ ${produktBilder} Post(s) mit Bild von der eigenen Produktseite belegt`);
  const layoutStats = assignLayouts(parts.social_posts, profile, outDir, input.company.name, bildKatalog, { kiSlots });
  // Motiv-Vorlagen nach der Bildzuordnung — Foto-Vorlagen für jeden Foto-Archetyp,
  // auch wenn dessen Motiv erst beim Rendern entsteht.
  assignTemplates(parts.social_posts, input.company.name, (post) =>
    Boolean(layoutMeta(post.visual?.layout)?.needsImage)
  );
  console.log(
    `  ✓ Layouts vergeben: ${new Set(parts.social_posts.map((p) => p.visual.layout)).size} Archetypen, ` +
    `${new Set(parts.social_posts.map((p) => p.visual.template)).size} Vorlagen, ` +
    `${layoutStats.imageSlots} mit Bild aus dem Pool` +
    (layoutStats.kiMotive ? `, ${layoutStats.kiMotive} Motiv(e) per KI beim Rendern` : "") +
    ` (${layoutStats.rotated} automatisch verteilt), Pool: ${layoutStats.poolSize}`
  );

  const result = {
    meta: {
      created_at: new Date().toISOString(),
      company_name: input.company.name,
      language: "de",
      generator_mode: offline ? "offline" : "ai",
    },
    strategy: parts.strategy,
    content_plan: parts.content_plan,
    social_posts: parts.social_posts,
    business_cards: buildBusinessCards(input),
    seo: buildSeo(parts.seo, audit),
    flyer: buildFlyer(parts.flyer, input),
    stationery: buildStationery(input),
    pitch: parts.pitch,
    qa: buildQa(input, profile, parts, layoutStats, audit, { offline }),
  };

  const { validate } = createValidator(packageSchemaFile);
  assertValid(result, validate, "marketing-package.json");

  writeJson(path.join(outDir, "marketing-package.json"), result);
  writeJson(path.join(outDir, "strategy", "marketing-strategy.json"), result.strategy);
  writeJson(path.join(outDir, "content", "content-plan.json"), result.content_plan);
  writeJson(path.join(outDir, "content", "social-posts.json"), result.social_posts);
  writeJson(path.join(outDir, "design", "business-cards.json"), result.business_cards);
  writeJson(path.join(outDir, "design", "flyer.json"), result.flyer);
  writeJson(path.join(outDir, "design", "stationery.json"), result.stationery);
  writeJson(path.join(outDir, "strategy", "pitch.json"), result.pitch);
  writeJson(path.join(outDir, "qa", "qa-report.json"), result.qa);
  console.log(`✔ Marketingpaket erstellt: ${path.join(outDir, "marketing-package.json")} (Modus: ${result.meta.generator_mode})`);
  return result;
}

// CLI-Einstieg
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2];
  const offline = process.argv.includes("--offline");
  if (!outDir) {
    console.error("Nutzung: node generate.js output/<firmen-slug> [--offline]");
    process.exit(1);
  }
  generateMarketingPackage(outDir, { offline }).catch((error) => {
    console.error("Generierung fehlgeschlagen:", error.message);
    if (error.validationErrors) console.error(JSON.stringify(error.validationErrors, null, 2));
    process.exit(1);
  });
}
