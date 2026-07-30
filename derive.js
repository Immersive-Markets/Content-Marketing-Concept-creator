/**
 * derive.js — Stufe 4: Assumption Engine.
 *
 * Erstellt aus ci-profile.json eine nachvollziehbare Marketing-Eingabe
 * (strategy/marketing-input.json). Regelbasiert und deterministisch —
 * Fakten (mit Quellenbelegen aus dem Profil), Ableitungen und
 * System-Defaults bleiben klar getrennt, damit das LLM in Stufe 5 nie
 * eine Annahme als Website-Fakt behandeln kann.
 *
 * Aufruf: node derive.js output/<firmen-slug>
 */

import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { readJson, writeJson, asArray } from "./lib/io.js";
import { createValidator, assertValid } from "./lib/validate.js";
import { cleanWhitespace, includesAny, stripLegalSuffix } from "./lib/text.js";
import { auditSite } from "./lib/seo-audit.js";
import { resolveLogo, resolveLogoVarianten } from "./lib/logo.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const schemaFile = path.join(here, "schemas", "marketing-input.schema.json");

function statement(id, value, origin, confidence, evidence = []) {
  return { id, value: cleanWhitespace(value), origin, confidence, evidence };
}

// ── Generische Klassifikations-Regeln (bewusst KEINE firmenspezifischen Begriffe) ──

const B2B_KEYWORDS = [
  "b2b", "unternehmen", "geschäftskunden", "firmenkunden", "industrie", "hersteller",
  "gewerbe", "mittelstand", "betriebe", "händler", "partner", "zulieferer", "kommunen",
];
const B2C_KEYWORDS = [
  "b2c", "privatkunden", "endkunden", "verbraucher", "consumer", "privathaushalte",
  "für zuhause", "familien", "endverbraucher",
];

function inferOrientation(profile) {
  const text = [
    profile.firma?.branche, profile.firma?.zielgruppe, profile.firma?.kurzbeschreibung,
    ...asArray(profile.produkte).map((p) => p.zielgruppe),
  ].filter(Boolean).join(" ");
  const b2b = includesAny(text, B2B_KEYWORDS);
  const b2c = includesAny(text, B2C_KEYWORDS);
  if (b2b && b2c) return "mixed";
  if (b2b) return "b2b";
  if (b2c) return "b2c";
  return "unknown";
}

function inferMarketScope(profile) {
  const text = [
    profile.firma?.standort, profile.firma?.kurzbeschreibung, profile.firma?.zielgruppe,
    ...asArray(profile.firma?.usps),
  ].filter(Boolean).join(" ");
  if (includesAny(text, ["global", "weltweit", "international", "export", "ländern"])) return "international";
  if (includesAny(text, ["deutschlandweit", "bundesweit", "national", "dach-raum", "deutschland, österreich"])) return "national";
  if (includesAny(text, ["regional", "in der region", "umkreis", "vor ort", "raum "])) return "regional";
  return "unknown";
}

function isRegulated(profile) {
  const text = [
    profile.firma?.branche, profile.firma?.kurzbeschreibung,
    ...asArray(profile.verbal_identity?.sprachmuster?.wiederkehrende_begriffe),
  ].filter(Boolean).join(" ");
  return includesAny(text, [
    "pharma", "medizin", "gesundheit", "klinik", "arznei", "therapie",
    "finanz", "versicherung", "bank", "vermögens",
    "rechtsanwalt", "rechtsberatung", "kanzlei", "steuerberat",
    "lebensmittel", "energieversorg",
  ]);
}

// ── Kanal-Scores ─────────────────────────────────────────────────────────

function deriveChannelScores(profile, orientation, marketScope) {
  const peopleVisible = Boolean(profile.visual_identity?.bildsprache?.menschen_sichtbar);
  const motiveCount = asArray(profile.visual_identity?.bildsprache?.motive).length;
  const employerSignals = includesAny(
    [profile.firma?.kurzbeschreibung, ...asArray(profile.verbal_identity?.werte)].filter(Boolean).join(" "),
    ["mitarbeit", "karriere", "team", "ausbildung", "familienunternehmen", "arbeitgeber"]
  );
  const technical = Number(profile.verbal_identity?.tone_of_voice?.fachlichkeit || 3) >= 4;

  let linkedin = orientation === "b2b" ? 0.9 : orientation === "mixed" ? 0.75 : 0.55;
  if (technical) linkedin += 0.05;
  if (marketScope === "international") linkedin += 0.03;

  let instagram = peopleVisible ? 0.65 : 0.45;
  if (motiveCount >= 3) instagram += 0.08;
  if (employerSignals) instagram += 0.08;
  if (orientation === "b2c") instagram += 0.1;

  let facebook = marketScope === "local" || marketScope === "regional" ? 0.7 : 0.45;
  if (employerSignals) facebook += 0.08;
  if (orientation === "b2c") facebook += 0.1;

  const clamp = (v) => Math.max(0, Math.min(1, Math.round(v * 100) / 100));
  return [
    {
      channel: "linkedin",
      score: clamp(linkedin),
      role: "Fachautorität, B2B-Vertrauen und Lead-Anbahnung",
      reasons: [
        orientation === "b2b" ? "B2B-Ausrichtung erkannt" : "Unternehmenskommunikation geeignet",
        technical ? "Hoher fachlicher Erklärungsbedarf" : "Kompetenzaufbau möglich",
      ],
    },
    {
      channel: "instagram",
      score: clamp(instagram),
      role: "Visuelle Markenwelt, Menschen und Arbeitgeberkommunikation",
      reasons: [
        peopleVisible ? "Menschen sind Teil der vorhandenen Bildsprache" : "Visuelle Formate ergänzen den Auftritt",
        employerSignals ? "Arbeitgeber- und Kulturthemen vorhanden" : "Einblicke können Nähe schaffen",
      ],
    },
    {
      channel: "facebook",
      score: clamp(facebook),
      role: "Breite Unternehmenskommunikation, Community und regionale Reichweite",
      reasons: [
        marketScope === "regional" || marketScope === "local" ? "Regionaler Bezug erkannt" : "Ergänzender Reichweitenkanal",
        employerSignals ? "Karriere- und Unternehmensmeldungen geeignet" : "Unternehmensnews können zweitverwertet werden",
      ],
    },
  ].sort((a, b) => b.score - a.score);
}

// ── Content-Pillars ──────────────────────────────────────────────────────

function derivePillars(profile) {
  const productUrls = asArray(profile.produkte).map((p) => p.url).filter(Boolean);
  const quelleUrl = profile.meta?.quelle_url;
  return [
    {
      id: "expertise",
      name: "Fachwissen & Problemlösung",
      share_percent: 30,
      rationale: "Erklärungsbedürftige Leistungen werden in verständliche, vertrauensbildende Inhalte übersetzt.",
      source_refs: productUrls.slice(0, 3),
    },
    {
      id: "services",
      name: "Leistungen & Kundennutzen",
      share_percent: 25,
      rationale: "Das Leistungsspektrum wird entlang konkreter Nutzenversprechen erklärt statt nur aufgezählt.",
      source_refs: productUrls.slice(0, 4),
    },
    {
      id: "trust",
      name: "Vertrauen, Qualität & Verantwortung",
      share_percent: 20,
      rationale: "Werte und Qualitätsversprechen aus dem Markenauftritt werden mit belegbaren Inhalten unterlegt.",
      source_refs: quelleUrl ? [quelleUrl] : [],
    },
    {
      id: "people",
      name: "Menschen & Unternehmenskultur",
      share_percent: 15,
      rationale: "Mitarbeitende und authentische Einblicke machen die Marke nahbar und stärken Recruiting und Reputation.",
      source_refs: [],
    },
    {
      id: "proof",
      name: "Zahlen, Entwicklung & Nachweise",
      share_percent: 10,
      rationale: "Nur belegte Zahlen und überprüfbare Entwicklungen — Glaubwürdigkeit ohne unbelegte Superlative.",
      source_refs: asArray(profile.firma?.belege).map((b) => b.url).filter(Boolean).slice(0, 3),
    },
  ];
}

// ── Hauptfunktion ────────────────────────────────────────────────────────

export async function deriveMarketingInput(outDir, { page = null } = {}) {
  const profile = readJson(path.join(outDir, "ci-profile.json"));

  // SEO/GEO-Audit: deterministisch aus den gespeicherten Seiten-HTMLs.
  // Faktenbasis für die Empfehlungen in Call C und die Scorecard im Report.
  const audit = auditSite(outDir);
  writeJson(path.join(outDir, "strategy", "seo-audit.json"), audit);
  console.log(`  SEO/GEO-Audit: ${audit.meta.pages_audited}/${audit.meta.pages_total} Seiten ausgewertet, ${audit.scorecard.filter((c) => c.status !== "ok").length} Befund(e)`);

  const orientation = inferOrientation(profile);
  const marketScope = inferMarketScope(profile);
  const regulated = isRegulated(profile);
  const website = profile.meta?.quelle_url || "";
  const companyName = profile.firma?.name || "Unbekanntes Unternehmen";
  const shortName = stripLegalSuffix(companyName) || companyName;

  // Personen kommen aus der LLM-Extraktion (Impressum) — nicht mehr aus Regex.
  const people = asArray(profile.firma?.personen).map((p) => ({
    name: p.name,
    role: p.funktion ?? null,
    email: p.email ?? null,
    telefon: p.telefon ?? null,
    source_url: p.quelle_url ?? null,
    textbeleg: p.textbeleg ?? null,
  }));

  // Fakten: Basisdaten + jeder Beleg aus dem Profil als eigene belegte Aussage.
  const facts = [
    statement("company_name", companyName, "website_fact", 0.98),
    ...(profile.firma?.branche
      ? [statement("industry", profile.firma.branche, "website_fact", 0.85)]
      : []),
    ...(profile.firma?.zielgruppe
      ? [statement("target_group", profile.firma.zielgruppe, "website_fact", 0.8)]
      : []),
    ...asArray(profile.firma?.belege).slice(0, 12).map((beleg, index) =>
      statement(`beleg_${index + 1}`, beleg.aussage, "website_fact", 0.9, [
        { url: beleg.url ?? null, quote: beleg.zitat },
      ])
    ),
  ];

  const inferences = [
    statement(
      "business_orientation",
      `Der Auftritt ist überwiegend ${orientation === "unknown" ? "nicht eindeutig zuordenbar" : orientation.toUpperCase()}-orientiert.`,
      "derived_inference",
      orientation === "unknown" ? 0.4 : 0.85
    ),
    statement(
      "market_scope",
      `Der kommunizierte Marktbezug ist ${marketScope === "unknown" ? "nicht eindeutig erkennbar" : marketScope}.`,
      "derived_inference",
      marketScope === "unknown" ? 0.4 : 0.8
    ),
    statement(
      "primary_marketing_goal",
      "Vertrauen aufbauen und qualifizierte Anfragen vorbereiten.",
      "derived_inference",
      orientation === "b2b" ? 0.75 : 0.6
    ),
  ];

  const defaults = [
    statement("planning_horizon", "4 Wochen", "system_default", 1),
    statement("publishing_frequency", "3 Beiträge pro Woche über alle Kanäle", "system_default", 1),
    statement("primary_cta", "Mehr erfahren oder unverbindlich Kontakt aufnehmen", "system_default", 0.7),
    statement("approval", "Alle Inhalte benötigen vor Veröffentlichung eine fachliche Freigabe.", "system_default", 1),
  ];

  // Assets: Bilder kommen bereits größensortiert aus dem Crawl.
  const bilder = asArray(profile.assets?.bilder).map((b) => (typeof b === "string" ? { pfad: b } : b));
  // Logo NICHT einfach [0] — das ist in DOM-Reihenfolge oft ein Header-Icon.
  // resolveLogo() zieht die vom LLM erkannte primaer_url heran (siehe lib/logo.js).
  const logo = resolveLogo(profile, outDir);
  // Die Hell/Dunkel-Fassung wird gemessen, nicht geraten: dafür braucht
  // lib/logo-tone.js eine Page, die das Logo rastert. Keine Live-Website nötig
  // — es geht nur um lokale Dateien als data-URI. Muster wie in brief.js.
  let ownBrowser = null;
  let tonPage = page;
  if (logo && !tonPage) {
    ownBrowser = await chromium.launch({ headless: true });
    tonPage = await ownBrowser.newPage();
  }
  let logoVarianten;
  try {
    logoVarianten = await resolveLogoVarianten(tonPage, profile, outDir, logo);
  } finally {
    if (ownBrowser) await ownBrowser.close();
  }
  const input = {
    meta: {
      created_at: new Date().toISOString(),
      source_profile: path.join(outDir, "ci-profile.json"),
      mode: "leadmagnet",
    },
    company: {
      name: companyName,
      short_name: shortName,
      industry: profile.firma?.branche || "Nicht eindeutig ermittelt",
      description: profile.firma?.kurzbeschreibung || "",
      target_group: profile.firma?.zielgruppe || "Nicht eindeutig ermittelt",
      business_orientation: orientation,
      market_scope: marketScope,
      website,
      contact: {
        email: profile.firma?.kontakt?.email ?? null,
        phone: profile.firma?.kontakt?.telefon ?? null,
        address: profile.firma?.kontakt?.adresse ?? profile.firma?.standort ?? null,
      },
      // ?.-Kette: ältere ci-profile.json ohne rechtsangaben bleiben lauffähig.
      legal: {
        ust_id: profile.firma?.rechtsangaben?.ust_id ?? null,
        handelsregister: profile.firma?.rechtsangaben?.handelsregister ?? null,
        registergericht: profile.firma?.rechtsangaben?.registergericht ?? null,
      },
    },
    facts,
    inferences,
    defaults,
    channel_scores: deriveChannelScores(profile, orientation, marketScope),
    content_pillars: derivePillars(profile),
    people,
    asset_selection: {
      logo: logo?.pfad ?? null,
      logo_source: logo?.grund ?? "kein_logo",
      ...logoVarianten,
      hero_image: bilder[0]?.pfad || null,
      screenshots: asArray(profile.assets?.screenshots).slice(0, 3),
    },
    guardrails: {
      tone: asArray(profile.verbal_identity?.tone_of_voice?.attribute),
      no_gos: asArray(profile.verbal_identity?.no_gos_abgeleitet),
      regulated_industry: regulated,
      claims_policy: regulated
        ? "Nur belegte Unternehmens- und Leistungsangaben verwenden; keine medizinischen, rechtlichen oder finanziellen Wirk- und Erfolgsversprechen, keine unbestätigten Compliance-Claims."
        : "Nur belegte Unternehmens- und Leistungsangaben verwenden; keine unbestätigten Superlative oder Erfolgszusagen.",
      review_required: true,
    },
  };

  const { validate } = createValidator(schemaFile);
  assertValid(input, validate, "marketing-input.json");
  const file = writeJson(path.join(outDir, "strategy", "marketing-input.json"), input);
  console.log(`✔ Marketing-Eingabe erstellt: ${file}`);
  console.log(`  ${people.length} Person(en) aus dem Profil, ${facts.length} Fakten (davon ${asArray(profile.firma?.belege).length} mit Beleg); Primärkanal: ${input.channel_scores[0].channel}`);
  const logoMasse = logo?.kandidat?.breite && logo?.kandidat?.hoehe ? ` ${logo.kandidat.breite}×${logo.kandidat.hoehe}` : "";
  console.log(`  Logo: ${logo?.pfad ?? "keins gefunden"}${logoMasse} (Auswahl: ${input.asset_selection.logo_source})`);
  if (input.asset_selection.logo_source === "fallback_erstes") {
    console.warn("  ⚠ Logo nur per Fallback gewählt (keine primaer_url-Zuordnung, keine Wortmarken-Proportion) — bitte prüfen.");
  }
  return input;
}

// CLI-Einstieg
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2];
  if (!outDir) {
    console.error("Nutzung: node derive.js output/<firmen-slug>");
    process.exit(1);
  }
  try {
    await deriveMarketingInput(outDir);
  } catch (error) {
    console.error(error.message);
    if (error.validationErrors) console.error(JSON.stringify(error.validationErrors, null, 2));
    process.exit(1);
  }
}
