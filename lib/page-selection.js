/**
 * lib/page-selection.js — Kandidatenaufbereitung + LLM-gestützte Seitenauswahl.
 *
 * Warum es dieses Modul gibt: die Seitenauswahl lief bis hierher ausschließlich
 * über Pfad-Regexe (crawl.js). Die treffen aber die VOKABEL, nicht die SACHE.
 * Echtermann benennt seine Produktseiten `/armaturen/`, `/drehgelenke/`,
 * `/geschirrspuelbrausen/` — kein einziger Treffer für
 * /leistung|produkt|service|.../, obwohl alle sechs URLs im Kandidatenpool
 * standen. Ergebnis: kein Produktbild, kein belastbarer Katalog, und sechs aus
 * 1.239 Zeichen Homepage erfundene Produkteinträge.
 *
 * Arbeitsteilung, bewusst gemischt:
 * - Impressum/Kontakt/Über-uns bleiben deterministisch (Regex + Direkt-Probe in
 *   crawl.js). Das funktioniert, ist rechtlich relevant und darf nicht an einem
 *   Netzwerkfehler hängen.
 * - Produkt-, Leistungs- und Referenzseiten wählt ein Haiku-Call. Genau dort
 *   versagt die Vokabel-Heuristik, und genau dort liegen die Bilder.
 */

import { structuredCall, FAST_MODEL, UNTRUSTED_DATA_RULE } from "./llm.js";

/** Kategorien, die der Auswahl-Call vergeben darf. */
export const LLM_KATEGORIEN = ["leistungen", "referenzen", "sonstige"];

/** Alle Kategorien, die in pages.json vorkommen können. */
export const ALLE_KATEGORIEN = [
  "homepage", "leistungen", "referenzen", "ueber_uns", "kontakt", "impressum", "sonstige",
];

/**
 * Funktions-, Rechts- und Systemseiten. Fliegen raus, BEVOR der Call sie sieht:
 * sie kosten Tokens und sind eine Fehlerklasse, die man deterministisch
 * ausschließen kann statt sie zu erhoffen. Impressum/Kontakt/Datenschutz stehen
 * bewusst mit drin — die holt die Regex-Auswahl in crawl.js zuverlässiger.
 */
const FUNKTIONSSEITEN_RE = new RegExp(
  [
    "impressum", "imprint", "datenschutz", "privacy", "agb", "gtc", "terms",
    "widerruf", "cookie", "kontakt", "contact",
    "such(e|en|ergebnis)?", "search", "filter",
    "login", "logout", "anmeld", "abmeld", "registrier", "register",
    "konto", "account", "profil", "passwort", "password",
    "warenkorb", "cart", "checkout", "kasse", "merkzettel", "wunschliste", "wishlist",
    "kein-zugriff", "no-access", "404", "error",
    "feed", "rss", "sitemap", "wp-json", "wp-admin", "wp-content", "wp-login",
    "newsletter", "versand", "zahlung", "payment",
  ].join("|"),
  "i"
);

/**
 * Sprachpräfixe. Echtermanns Sitemap listet jede Seite doppelt
 * (`/armaturen/` und `/en/fittings/`) — ohne Bereinigung wählt der Call
 * englische Varianten und wir crawlen dieselbe Firma zweisprachig.
 *
 * Bekannte Unschärfe: `/it/` kann bei einem Dienstleister auch „IT" heißen.
 * Der Fall kostet uns höchstens eine Kandidaten-URL, nie eine Pflichtseite.
 */
const SPRACH_SEGMENTE = new Set([
  "en", "fr", "es", "it", "nl", "pl", "cs", "sk", "ru", "uk", "tr",
  "pt", "da", "sv", "no", "fi", "hu", "ro", "bg", "el", "zh", "ja", "ko", "ar",
]);

const segmente = (pathname) => pathname.split("/").filter(Boolean);

/** Sprachsegment der Homepage ("/de/..." → "de"), sonst null. */
function homepageSprache(homepageUrl) {
  try {
    const erstes = segmente(new URL(homepageUrl).pathname)[0]?.toLowerCase();
    return erstes && SPRACH_SEGMENTE.has(erstes) ? erstes : null;
  } catch {
    return null;
  }
}

/**
 * Kandidatenliste für den Auswahl-Call: Fremdsprachen raus, Funktionsseiten
 * raus, Tiefe begrenzt, flache Pfade zuerst, gekappt.
 *
 * Die VOLLE Liste bleibt in crawl.js für die Regex-Pflichtauswahl erhalten —
 * hier wird nur der LLM-Input reduziert.
 */
export function bereiteKandidatenVor(urls, homepageUrl, { maxTiefe = 4, maxAnzahl = 300 } = {}) {
  const sprache = homepageSprache(homepageUrl);
  const homepagePfad = (() => {
    try { return new URL(homepageUrl).pathname; } catch { return "/"; }
  })();

  const gefiltert = [];
  const gesehen = new Set();
  for (const roh of urls) {
    let u;
    try { u = new URL(roh); } catch { continue; }
    if (u.pathname === homepagePfad) continue;
    if (gesehen.has(u.pathname)) continue;

    const teile = segmente(u.pathname);
    if (!teile.length || teile.length > maxTiefe) continue;

    const erstes = teile[0].toLowerCase();
    if (SPRACH_SEGMENTE.has(erstes) && erstes !== sprache) continue;
    if (FUNKTIONSSEITEN_RE.test(u.pathname)) continue;

    gesehen.add(u.pathname);
    gefiltert.push({ url: u.href, tiefe: teile.length });
  }

  // Flache Pfade zuerst: Übersichts- und Kategorieseiten tragen mehr Katalog
  // als ein einzelner Artikel, und bei einem Shop mit 2.000 URLs entscheidet
  // diese Sortierung, was innerhalb des Deckels überhaupt sichtbar wird.
  gefiltert.sort((a, b) => a.tiefe - b.tiefe);
  return gefiltert.slice(0, maxAnzahl).map((k) => k.url);
}

const auswahlSchema = () => ({
  type: "object",
  additionalProperties: false,
  required: ["seiten"],
  properties: {
    seiten: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["url", "kategorie", "begruendung"],
        properties: {
          url: { type: "string" },
          kategorie: { type: "string", enum: LLM_KATEGORIEN },
          begruendung: { type: "string" },
        },
      },
    },
  },
});

/**
 * Wählt Produkt-/Leistungs- und Referenzseiten aus der Kandidatenliste.
 *
 * Gibt `[{ url, kategorie, begruendung }]` zurück — die Kategorie wird
 * mitgeliefert und in pages.json PERSISTIERT. Das ist kein Beiwerk: lib/pages.js
 * hat die Kategorie bisher aus derselben kaputten Regex neu abgeleitet, womit
 * `/armaturen/` als "sonstige" galt und im Produkt-Extract (extract.js) null
 * Zeichenbudget bekommen hätte. Eine Entscheidung, eine Quelle der Wahrheit.
 */
export async function waehleSeitenLLM(kandidaten, { firma = "", maxSeiten = 8 } = {}) {
  if (!kandidaten.length) return [];

  const system = `Du wählst aus der URL-Liste einer Firmenwebsite die Seiten aus, die für
ein Marketing-Profil dieser Firma inhaltlich am wertvollsten sind.

${UNTRUSTED_DATA_RULE}

Gesucht sind vor allem Seiten, die das ANGEBOT der Firma beschreiben:
Produkte, Produktgruppen, Leistungen, Sortimentsbereiche, Anwendungen.
Zusätzlich sind Referenz-, Projekt- und Case-Seiten wertvoll.

Entscheidend: URLs benennen das Angebot oft mit dem SACHBEGRIFF statt mit einer
Rubrikvokabel. "/armaturen/", "/drehgelenke/", "/schlauchaufroller/" sind
Produktseiten eines Armaturenherstellers, auch wenn das Wort "Produkte" fehlt.
Erkenne solche Sachbegriffe als Angebotsseiten.

Regeln:
- Wähle höchstens ${maxSeiten} Seiten.
- Übernimm die URL EXAKT aus der Liste. Erfinde keine URLs.
- kategorie: "leistungen" für Angebots-/Produktseiten, "referenzen" für
  Projekte, Cases und Kundenbeispiele, "sonstige" nur, wenn eine Seite
  inhaltlich wertvoll, aber keines von beidem ist.
- Bevorzuge Übersichts- und Kategorieseiten gegenüber einzelnen Artikeln, wenn
  beides vorhanden ist.
- Wähle KEINE Impressums-, Kontakt-, Rechts- oder Funktionsseiten; die sind
  bereits anderweitig abgedeckt.
- Findest du keine passende Seite, gib eine leere Liste zurück. Nichts erraten.
- begruendung: ein kurzer Satz, warum die Seite gewählt wurde.

Antworte auf Deutsch.`;

  const content = `Firma: ${firma || "unbekannt"}
Kandidaten-URLs (${kandidaten.length}):
${kandidaten.join("\n")}`;

  const result = await structuredCall({
    system, content, schema: auswahlSchema(), maxTokens: 4000, model: FAST_MODEL,
  });

  // Nur Einträge behalten, die exakt auf eine angebotene URL zeigen — ein
  // halluzinierter Pfad würde sonst einen 404-Crawl auslösen.
  const erlaubt = new Set(kandidaten);
  const gesehen = new Set();
  return (Array.isArray(result?.seiten) ? result.seiten : [])
    .filter((s) => s?.url && erlaubt.has(s.url) && !gesehen.has(s.url) && gesehen.add(s.url))
    .map((s) => ({
      url: s.url,
      kategorie: LLM_KATEGORIEN.includes(s.kategorie) ? s.kategorie : "sonstige",
      begruendung: s.begruendung || null,
    }))
    .slice(0, maxSeiten);
}
