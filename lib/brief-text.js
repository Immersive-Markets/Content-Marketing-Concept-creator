/**
 * lib/brief-text.js — Textstufe des Akquise-Briefs (ein Structured-Output-Call).
 *
 * Der Brief wird gedruckt und postalisch verschickt. Nach dem Druck ist keine
 * Korrektur mehr möglich — deshalb gilt hier ein härterer Vertrag als im
 * restlichen Paket: JEDE faktische Aussage über die Zielfirma muss auf eine ID
 * aus dem Belegkatalog zeigen. Nicht auflösbare Belege führen dazu, dass der
 * betreffende Satz VERWORFEN wird; bleibt zu wenig übrig, bricht der Schritt ab
 * (kein stiller Fallback — siehe generate.js / lib/quality-gate.js).
 *
 * Der Katalog besteht ausschließlich aus deterministisch gewonnenem Material:
 *   FACT:<id>  — Fakten aus derive.js (inkl. wörtlicher Website-Belege)
 *   PROD:<n>   — Produkte/Leistungen aus dem CI-Profil
 *   SEO:<id>   — gemessene Website-Checks aus lib/seo-audit.js
 */

import { structuredCall, UNTRUSTED_DATA_RULE, MODEL } from "./llm.js";
import { asArray } from "./io.js";

/** Rollen, die als Entscheider gelten — Reihenfolge = Priorität. */
const ENTSCHEIDER = [
  /geschäftsführ|geschaeftsfuehr|inhaber|gründer|gruender|founder|vorstand|\bceo\b|president|präsident/i,
  /prokurist|managing|leitung|leiter|head of|marketing/i,
];

/**
 * Wählt die Person, an die der Brief geht: die erste mit Entscheider-Funktion.
 *
 * Ohne Treffer bleibt der Empfänger bewusst leer — dann geht der Brief an
 * "Sehr geehrte Damen und Herren". Das Impressum liefert oft nur Sekretariat
 * oder Fachpersonal; die als Geschäftsführung anzuschreiben wäre peinlicher
 * als die neutrale Anrede.
 */
export function pickEmpfaenger(personen) {
  const liste = asArray(personen).filter((p) => p?.name);
  if (!liste.length) return { person: null, weitere: [] };
  for (const muster of ENTSCHEIDER) {
    const treffer = liste.find((p) => muster.test(p.funktion || p.role || ""));
    if (treffer) return { person: treffer, weitere: liste.filter((p) => p !== treffer) };
  }
  return { person: null, weitere: liste };
}

/**
 * Baut den Belegkatalog. Jeder Eintrag ist eine Aussage, die durch die Website
 * selbst gedeckt ist — entweder wörtlich zitiert oder technisch gemessen.
 */
export function buildBelegKatalog({ profile, input, pkg }) {
  const katalog = new Map();

  for (const fact of asArray(input.facts)) {
    if (fact.origin !== "website_fact" || !fact.value) continue;
    const zitat = asArray(fact.evidence)[0];
    katalog.set(`FACT:${fact.id}`, {
      art: "website",
      aussage: String(fact.value),
      zitat: zitat?.quote || null,
      quelle: zitat?.url || null,
    });
  }

  asArray(profile.produkte).slice(0, 8).forEach((produkt, index) => {
    if (!produkt?.name) return;
    katalog.set(`PROD:${index + 1}`, {
      art: "produkt",
      aussage: [produkt.name, produkt.nutzen || produkt.beschreibung].filter(Boolean).join(" — "),
      zitat: null,
      quelle: produkt.quelle_url || null,
    });
  });

  for (const check of asArray(pkg.seo?.checks)) {
    if (!check?.id) continue;
    katalog.set(`SEO:${check.id}`, {
      art: "messung",
      status: check.status,
      aussage: `${check.label}: ${check.details}`,
      zitat: null,
      quelle: null,
    });
  }

  return katalog;
}

function katalogText(katalog) {
  return [...katalog.entries()]
    .map(([id, eintrag]) => {
      const status = eintrag.status ? ` [Status: ${eintrag.status}]` : "";
      const zitat = eintrag.zitat ? ` (Website-Zitat: "${eintrag.zitat}")` : "";
      return `- ${id}${status}: ${eintrag.aussage}${zitat}`;
    })
    .join("\n");
}

function systemPrompt({ imBrand, empfaenger, firmenName, kurzName, katalog, url, gueltigBis }) {
  const person = imBrand.person;
  const anredeRegel = empfaenger
    ? `Empfänger: ${empfaenger.name}, ${empfaenger.funktion || "Geschäftsführung"}.
Leite die Anrede aus dem Vornamen ab: "Guten Tag Herr <Nachname>," bzw. "Guten Tag Frau <Nachname>,".
Setze anrede.sicherheit auf "unsicher", sobald der Vorname nicht eindeutig einem
Geschlecht zuzuordnen ist (Unisex-Vornamen, abgekürzte Vornamen, im deutschen
Sprachraum unübliche Vornamen). Rate im Zweifel nicht ins Blaue — markiere.`
    : `Es ist keine Ansprechperson bekannt. anrede.zeile MUSS exakt
"Sehr geehrte Damen und Herren," lauten, anrede.sicherheit "sicher".`;

  return `Du schreibst einen postalischen Erstkontakt-Brief für ${person.name} (${imBrand.brand.name}, ${person.role}).

${UNTRUSTED_DATA_RULE}

AUSGANGSLAGE
${person.name} hat auf eigene Initiative und allein auf Basis der öffentlichen
Website von ${kurzName} ein komplettes Marketingkonzept erstellt: Analyse,
Strategie, 4-Wochen-Contentplan, fertige Social-Media-Motive, Flyer, Briefbogen,
Visitenkarten und eine Präsentation — alles im Branding von ${kurzName}.
Der Empfänger kann das Ergebnis unter ${url} kostenlos und ohne jede
Verpflichtung herunterladen. Die Seite ist bis zum ${gueltigBis} abrufbar.

HALTUNG — das Wichtigste an diesem Brief
Der Brief ist ein WERBEGESCHENK, kein Eindringen. Er beginnt mit dem, was der
Empfänger bekommt, nicht damit, dass niemand danach gefragt hat. Die
Verkaufsabsicht wird offen benannt ("Ich möchte Sie als Kunden gewinnen") —
das ist ehrlich und entwaffnend. Sie wird aber NICHT zur Entschuldigung
ausgebaut. Vermeide vollständig: "ungefragt", "unaufgefordert", "einfach mal",
"ich hoffe, Sie nehmen es mir nicht übel", "Entschuldigen Sie die Störung".

${anredeRegel}

BELEGKATALOG — die EINZIGE zulässige Quelle für Aussagen über ${kurzName}:
${katalogText(katalog)}

HARTE REGELN
1. Jede Tatsachenbehauptung über ${kurzName} braucht mindestens eine passende
   beleg_id aus dem Katalog. Erfinde keine IDs und keine Zahlen.
2. Absätze ohne Tatsachenbehauptung (z.B. dein Angebot, dein Vorgehen, Absatz 3)
   bekommen ein leeres beleg_ids-Array. Es ist NICHT erforderlich, dass
   irgendein Absatz Belege trägt — baue eine beleg_id nur ein, wo sie natürlich
   passt, nie um einer Beleg-Pflicht willen. Ein zufälliger Fakt aus dem Katalog
   nur zum Beleg-haben ist falsch.
3. Keine Superlative über den Empfänger, keine Schmeichelei, keine erfundenen
   Erfolgsversprechen, keine Prozentzahlen ohne Beleg.
4. Bewertungen der bisherigen Kommunikation oder des Marketings von ${kurzName}
   ("wirkt unstrukturiert", "findet zu wenig Raum", "wird nicht genutzt") sind nur
   erlaubt, wenn ein SEO:-Beleg sie direkt trägt. Sonst weglassen — ein
   unbelegter Vorwurf im Erstkontakt kostet das Gespräch.
5. Die drei "befunde" für die Rückseite stammen bevorzugt aus SEO:-Einträgen mit
   Status "fehlt" oder "teilweise" — sachlich formuliert als Beobachtung, nicht
   als Vorwurf. beleg_id ist dort Pflicht (genau eine ID).

STIL
- Schreibe durchgängig in der ICH-Form. ${person.name} schreibt persönlich —
  "wir", "unser Team" oder "unsere Agentur" sind falsch und wirken aufgeblasen.
- Nenne die Firma im Fließtext IMMER "${kurzName}". Die vollständige Firmierung
  "${firmenName}" steht bereits im Anschriftfeld und gehört nicht in den Text.
- Sie-Form, geschäftlich, freundlich, direkt, kompetent, ohne Agenturjargon.
- Kurze Hauptsätze. Keine Schachtelsätze, keine Einschübe, kein Passiv-Nebel.
- Das Wesentliche zuerst; jeder Absatz höchstens drei Sätze.
- Keine Ausrufezeichen, keine Emojis, keine Marketingfloskeln ("revolutionär",
  "maßgeschneidert", "Synergien", "auf Augenhöhe").

INHALT DER FELDER
- betreff: Sachbetreff ohne Ausrufezeichen. HARTE GRENZE: maximal 90 Zeichen
  INSGESAMT (inkl. Leerzeichen und "${kurzName}") — zähle nach, bevor du
  antwortest. Muster: "${kurzName}: Ihr Marketingkonzept, kostenfrei". Ist
  "${kurzName}" lang, kürze die Zusätze ("kostenfrei, unverbindlich" →
  "kostenfrei") oder lass sie weg, aber überschreite die 90 Zeichen nie.
- absaetze: GENAU 4 Absätze in dieser Reihenfolge, jeder höchstens 300 Zeichen
  (harte Grenze 420 — der Brief muss auf eine Seite passen):
  (1) DAS GESCHENK. Was da vor ihm liegt und dass es ihm gehört. Beginne mit der
      Sache, nicht mit dir. Konkret und ohne Vorrede, etwa in der Art:
      "Vor Ihnen liegt ein fertiges Marketingkonzept für ${kurzName}. Es gehört
      Ihnen — kostenlos und ohne Bedingungen." Formuliere es in eigenen Worten.
  (2) DIE ABSICHT, OFFEN. Warum es das gibt: Du möchtest ${kurzName} als Kunden
      gewinnen und hältst gemachte Arbeit für überzeugender als eine
      Bewerbungsmappe. Dieser Absatz enthält den kernsatz (siehe unten).
  (3) DIE BASIS. Ein kurzer Satz, dass die öffentliche Webpräsenz von
      ${kurzName} die Grundlage für dieses Konzept war — sinngemäß:
      "Ich habe die öffentliche Webpräsenz von ${kurzName} als Grundlage
      genommen und dieses Konzept daraus entwickelt." Formuliere es in eigenen
      Worten, aber ändere nichts an der Aussage. Enthält KEINE
      Tatsachenbehauptung über ${kurzName} und braucht daher keine beleg_id —
      erfinde hier keine Beobachtung, keine Details, keine Fakten.
  (4) DER ZUGANG. Was unter ${url} bereitliegt (Konzept, Motive, Druckdaten,
      Analyse), dass alles frei verwendbar ist und bis ${gueltigBis} abrufbar.
- kernsatz: Der eine Satz aus Absatz 2, der im Druck hervorgehoben wird. Er sagt,
  was bleibt, wenn nichts daraus wird — sinngemäß: "Gefällt es Ihnen nicht,
  behalten Sie alles trotzdem." Er MUSS wörtlich und identisch in Absatz 2
  vorkommen (gleiche Zeichen, gleiche Satzzeichen), sonst ist er unbrauchbar.
- cta: Bitte um ein kurzes Teams-Gespräch (15-20 Minuten), in dem das Konzept
  persönlich vorgestellt wird. Freundlich, ohne Druck, ohne Dringlichkeitsmasche.
- vorschau_intro: Ein Satz als Unterzeile der Social-Media-Vorschauseite. Er muss
  klarmachen, dass die gezeigten Beiträge ein AUSZUG sind und das vollständige
  Konzept online liegt.
- nachfass_mail: Kurze Mail für die Wiedervorlage in etwa zwei Wochen. Betreff
  sachlich, Text maximal fünf kurze Sätze, enthält den Hinweis auf ${url} und
  das Datum ${gueltigBis}. Keine Anrede-Platzhalter wie [Name] verwenden —
  schreibe die Anrede aus.
- telefonnotiz: aufhaenger = ein Satz für den Gesprächseinstieg am Telefon.
  gespraechspunkte = 3 belegte Stichpunkte, die im Gespräch tragen.`;
}

/**
 * Prüft alle beleg_ids gegen den Katalog. Nicht auflösbare Aussagen werden
 * verworfen statt gedruckt.
 * @returns {{brief: object, verworfen: string[]}}
 */
export function enforceBelege(brief, katalog) {
  const verworfen = [];
  const bekannt = (id) => katalog.has(id);

  const absaetze = [];
  for (const absatz of brief.absaetze) {
    const ids = asArray(absatz.beleg_ids);
    const unbekannt = ids.filter((id) => !bekannt(id));
    if (ids.length && unbekannt.length === ids.length) {
      verworfen.push(`Absatz verworfen (kein Beleg auflösbar: ${unbekannt.join(", ")}): "${absatz.text.slice(0, 80)}…"`);
      continue;
    }
    if (unbekannt.length) {
      verworfen.push(`Beleg-ID(s) ${unbekannt.join(", ")} unbekannt — Absatz behalten, IDs entfernt.`);
    }
    absaetze.push({ text: absatz.text, beleg_ids: ids.filter(bekannt) });
  }

  // Der kernsatz wird im Druck hervorgehoben — dafür muss er wörtlich in einem
  // Absatz stehen. Steht er nicht drin (oder wurde sein Absatz verworfen),
  // entfällt die Hervorhebung, statt einen zweiten, doppelten Satz zu drucken.
  let kernsatz = String(brief.kernsatz ?? "").trim();
  if (kernsatz && !absaetze.some((a) => a.text.includes(kernsatz))) {
    verworfen.push(`Kernsatz steht nicht wörtlich im Brieftext — Hervorhebung entfällt: "${kernsatz.slice(0, 60)}…"`);
    kernsatz = "";
  }

  const befunde = [];
  for (const befund of brief.befunde) {
    if (!bekannt(befund.beleg_id)) {
      verworfen.push(`Befund verworfen (Beleg ${befund.beleg_id} unbekannt): "${befund.titel}"`);
      continue;
    }
    befunde.push(befund);
  }

  if (absaetze.length < 3) {
    throw new Error(
      `Brieftext unbrauchbar: nur ${absaetze.length} von ${brief.absaetze.length} Absätzen sind belegt. ` +
      `Bitte Extraktion/derive prüfen.\n${verworfen.join("\n")}`
    );
  }
  if (befunde.length < 2) {
    throw new Error(
      `Brieftext unbrauchbar: nur ${befunde.length} belegte Befunde für die Analyseseite.\n${verworfen.join("\n")}`
    );
  }

  return { brief: { ...brief, absaetze, befunde, kernsatz }, verworfen };
}

/**
 * Erzeugt den Brieftext. Wirft bei jedem Problem — der Aufrufer darf daraus
 * niemals einen Platzhalterbrief machen.
 *
 * @returns {Promise<{brief: object, katalog: Map, verworfen: string[], model: string}>}
 */
export async function generateBriefText({ profile, input, pkg, imBrand, empfaenger, url, gueltigBis, schema, validate }) {
  const katalog = buildBelegKatalog({ profile, input, pkg });
  if (katalog.size < 3) {
    throw new Error(`Belegkatalog zu dünn (${katalog.size} Einträge) — kein belastbarer Brief möglich.`);
  }

  const firmenName = input.company?.name || profile.firma?.name;
  const kurzName = input.company?.short_name || firmenName;
  const system = systemPrompt({ imBrand, empfaenger, firmenName, kurzName, katalog, url, gueltigBis });

  const content = `Firma: ${firmenName}
Kurzbeschreibung: ${input.company?.description || profile.firma?.kurzbeschreibung || "—"}
Branche: ${input.company?.industry || "—"}
Zielgruppe: ${input.company?.target_group || "—"}
Tonalität der Firma: ${asArray(input.guardrails?.tone).join(", ") || "—"}

Empfohlene Kanäle aus der Analyse: ${asArray(pkg.strategy?.recommended_channels).map((c) => c.channel || c.name).filter(Boolean).join(", ") || "—"}
Content-Schwerpunkte: ${asArray(pkg.strategy?.content_pillars).map((p) => p.name || p.title).filter(Boolean).join(", ") || "—"}
Umfang des Pakets: ${asArray(pkg.social_posts).length} Social-Media-Motive, ${asArray(pkg.content_plan).length} geplante Beiträge über 4 Wochen, Flyer, Briefbogen, Visitenkarten${pkg.pitch ? ", Präsentation" : ""}.

Schreibe den Brief.`;

  const roh = await structuredCallMitSchemaRetry({ system, content, schema, validate });
  const { brief, verworfen } = enforceBelege(roh, katalog);
  return { brief, katalog, verworfen, model: MODEL };
}

/**
 * Ruft structuredCall auf und validiert das Ergebnis. Schlägt die
 * Schema-Validierung fehl (z.B. betreff > 90 Zeichen), bricht das nicht die
 * ganze Pipeline ab: der Fehler wird dem Modell als konkreter Korrekturauftrag
 * zurückgegeben, einmalig erneut versucht.
 */
async function structuredCallMitSchemaRetry({ system, content, schema, validate, maxVersuche = 2 }) {
  let letzterFehler;
  for (let versuch = 1; versuch <= maxVersuche; versuch++) {
    const aktuellesSystem = letzterFehler
      ? `${system}\n\nKORREKTUR ERFORDERLICH — dein vorheriger Versuch hat gegen das Schema
verstoßen:\n${letzterFehler}\nGib das komplette JSON erneut aus, diesmal ohne
diese Verstöße. Zähle betroffene Zeichenlängen nach, bevor du antwortest.`
      : system;
    const roh = await structuredCall({ system: aktuellesSystem, content, schema, maxTokens: 6000 });
    try {
      validate(roh, "brief.json");
      return roh;
    } catch (error) {
      if (versuch === maxVersuche) throw error;
      letzterFehler = (error.validationErrors || [])
        .map((e) => `- ${e.instancePath || "(root)"} ${e.message}`)
        .join("\n") || error.message;
    }
  }
}
