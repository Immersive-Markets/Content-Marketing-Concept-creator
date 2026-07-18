/**
 * lib/seo-audit.js — Deterministisches SEO/GEO-Audit über die gespeicherten
 * Seiten-HTMLs eines Crawls (html/NN-*.html). Kein LLM, kein Netzwerk:
 * Die Befunde sind die Faktenbasis, auf der Call C seine Empfehlungen
 * begründen MUSS (based_on referenziert die Scorecard-IDs).
 *
 * GEO = Generative Engine Optimization: Signale, die Inhalte für KI-Antworten
 * (ChatGPT, Perplexity, AI Overviews) zitierfähig machen — strukturierte
 * Daten (JSON-LD) und FAQ-/Antwortformate.
 */

import fs from "node:fs";
import path from "node:path";
import { parse } from "node-html-parser";
import { readJson } from "./io.js";

// Seiten über diesem Limit werden übersprungen statt geparst — schützt vor
// Ausreißern (z.B. inline-Bilder als Data-URIs), hält derive.js schnell.
const MAX_HTML_BYTES = 1_500_000;

const TITLE_MIN = 15;
const TITLE_MAX = 65;
const DESC_MIN = 50;
const DESC_MAX = 165;

function attr(root, selector, name) {
  return root.querySelector(selector)?.getAttribute(name)?.trim() || null;
}

function jsonldTypes(root) {
  const types = [];
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.text);
      const nodes = Array.isArray(data) ? data : data["@graph"] ? data["@graph"] : [data];
      for (const node of nodes) {
        const t = node?.["@type"];
        if (typeof t === "string") types.push(t);
        else if (Array.isArray(t)) types.push(...t.filter((x) => typeof x === "string"));
      }
    } catch {
      // Kaputtes JSON-LD ist selbst ein Befund: als Pseudo-Typ vermerken.
      types.push("(nicht parsebar)");
    }
  }
  return types;
}

function faqSignals(root, types) {
  const questionHeadings = root
    .querySelectorAll("h2, h3")
    .filter((h) => h.text.trim().endsWith("?")).length;
  return {
    question_headings: questionHeadings,
    details_elements: root.querySelectorAll("details").length,
    faq_schema: types.includes("FAQPage"),
  };
}

export function auditPage(html, url) {
  const root = parse(html, { blockTextElements: { script: true, style: false, noscript: false, pre: true } });

  const title = root.querySelector("title")?.text.trim() || null;
  const metaDescription = attr(root, 'meta[name="description"]', "content");
  const images = root.querySelectorAll("img");
  const imagesWithAlt = images.filter((img) => (img.getAttribute("alt") || "").trim().length > 0).length;
  const types = jsonldTypes(root);

  return {
    url,
    verfuegbar: true,
    title,
    title_length: title ? title.length : 0,
    meta_description: metaDescription,
    meta_description_length: metaDescription ? metaDescription.length : 0,
    h1_count: root.querySelectorAll("h1").length,
    canonical: attr(root, 'link[rel="canonical"]', "href"),
    lang: root.querySelector("html")?.getAttribute("lang")?.trim() || null,
    og: {
      title: Boolean(attr(root, 'meta[property="og:title"]', "content")),
      description: Boolean(attr(root, 'meta[property="og:description"]', "content")),
      image: Boolean(attr(root, 'meta[property="og:image"]', "content")),
    },
    images_total: images.length,
    images_with_alt: imagesWithAlt,
    jsonld_types: types,
    faq_signals: faqSignals(root, types),
  };
}

// ── Scorecard: Site-weite Aggregation der Seitenbefunde ──────────────────

const pct = (part, total) => (total ? Math.round((part / total) * 100) : 0);

/** status: alle Seiten ok → "ok", keine → "fehlt", sonst "teilweise". */
function coverageStatus(okCount, total) {
  if (!total) return "fehlt";
  if (okCount === total) return "ok";
  return okCount === 0 ? "fehlt" : "teilweise";
}

export function buildScorecard(pages) {
  const checked = pages.filter((p) => p.verfuegbar);
  const n = checked.length;
  const card = [];
  const push = (id, label, status, details) => card.push({ id, label, status, details });

  if (!n) {
    push("audit-basis", "Auswertbare Seiten", "fehlt", "Keine gespeicherten Seiten-HTMLs gefunden – Audit nicht möglich.");
    return card;
  }

  const withTitle = checked.filter((p) => p.title);
  const goodTitle = withTitle.filter((p) => p.title_length >= TITLE_MIN && p.title_length <= TITLE_MAX);
  push(
    "title-tags",
    "Title-Tags",
    coverageStatus(withTitle.length, n),
    `${withTitle.length}/${n} Seiten mit Title-Tag; ${goodTitle.length} davon in empfohlener Länge (${TITLE_MIN}–${TITLE_MAX} Zeichen).`
  );

  const titleCounts = new Map();
  for (const p of withTitle) titleCounts.set(p.title, (titleCounts.get(p.title) || 0) + 1);
  const duplicates = [...titleCounts.values()].filter((c) => c > 1).length;
  push(
    "duplicate-titles",
    "Eindeutige Title-Tags",
    duplicates === 0 ? "ok" : "teilweise",
    duplicates === 0
      ? "Alle Title-Tags sind eindeutig."
      : `${duplicates} Title-Tag(s) kommen auf mehreren Seiten identisch vor.`
  );

  const withDesc = checked.filter((p) => p.meta_description);
  const goodDesc = withDesc.filter((p) => p.meta_description_length >= DESC_MIN && p.meta_description_length <= DESC_MAX);
  push(
    "meta-descriptions",
    "Meta-Descriptions",
    coverageStatus(withDesc.length, n),
    `${withDesc.length}/${n} Seiten mit Meta-Description; ${goodDesc.length} davon in empfohlener Länge (${DESC_MIN}–${DESC_MAX} Zeichen).`
  );

  const oneH1 = checked.filter((p) => p.h1_count === 1);
  const noH1 = checked.filter((p) => p.h1_count === 0).length;
  const multiH1 = checked.filter((p) => p.h1_count > 1).length;
  push(
    "h1-struktur",
    "H1-Überschriften",
    coverageStatus(oneH1.length, n),
    `${oneH1.length}/${n} Seiten mit genau einer H1 (${noH1} ohne H1, ${multiH1} mit mehreren).`
  );

  const totalImages = checked.reduce((sum, p) => sum + p.images_total, 0);
  const totalAlt = checked.reduce((sum, p) => sum + p.images_with_alt, 0);
  const altPct = pct(totalAlt, totalImages);
  push(
    "alt-texte",
    "Alt-Texte für Bilder",
    totalImages === 0 ? "ok" : altPct >= 90 ? "ok" : altPct >= 40 ? "teilweise" : "fehlt",
    totalImages === 0
      ? "Keine Bilder in den ausgewerteten Seiten."
      : `${totalAlt} von ${totalImages} Bildern haben einen Alt-Text (${altPct} %).`
  );

  const withCanonical = checked.filter((p) => p.canonical);
  push(
    "canonical",
    "Canonical-Tags",
    coverageStatus(withCanonical.length, n),
    `${withCanonical.length}/${n} Seiten mit Canonical-Tag.`
  );

  const withLang = checked.filter((p) => p.lang);
  push(
    "lang-attribut",
    "Sprachauszeichnung (lang)",
    coverageStatus(withLang.length, n),
    withLang.length
      ? `${withLang.length}/${n} Seiten deklarieren die Sprache (${[...new Set(withLang.map((p) => p.lang))].join(", ")}).`
      : "Keine Seite deklariert die Inhaltssprache im <html>-Tag."
  );

  const fullOg = checked.filter((p) => p.og.title && p.og.description && p.og.image);
  const anyOg = checked.filter((p) => p.og.title || p.og.description || p.og.image);
  push(
    "og-tags",
    "Open-Graph-Tags (Social Preview)",
    fullOg.length === n ? "ok" : anyOg.length ? "teilweise" : "fehlt",
    `${fullOg.length}/${n} Seiten mit vollständigen OG-Tags (Titel, Beschreibung, Bild); ${anyOg.length} mit mindestens einem.`
  );

  // GEO: strukturierte Daten machen Fakten für KI-Antworten maschinenlesbar.
  const withJsonld = checked.filter((p) => p.jsonld_types.length > 0);
  const allTypes = [...new Set(checked.flatMap((p) => p.jsonld_types))];
  const hasOrg = allTypes.some((t) => ["Organization", "LocalBusiness", "Corporation"].includes(t));
  push(
    "schema-org",
    "Strukturierte Daten (Schema.org)",
    withJsonld.length === 0 ? "fehlt" : hasOrg ? "ok" : "teilweise",
    withJsonld.length === 0
      ? "Keine JSON-LD-Auszeichnung gefunden – Fakten sind für KI-Systeme nicht maschinenlesbar."
      : `${withJsonld.length}/${n} Seiten mit JSON-LD (Typen: ${allTypes.slice(0, 8).join(", ")})${hasOrg ? "" : "; kein Organization-Schema"}.`
  );

  // GEO: Frage-Antwort-Formate werden von KI-Suchen bevorzugt zitiert.
  const faqPages = checked.filter(
    (p) => p.faq_signals.faq_schema || p.faq_signals.question_headings >= 2 || p.faq_signals.details_elements >= 2
  );
  const hasFaqSchema = checked.some((p) => p.faq_signals.faq_schema);
  push(
    "faq-inhalte",
    "FAQ-/Antwortformate (KI-Sichtbarkeit)",
    hasFaqSchema ? "ok" : faqPages.length ? "teilweise" : "fehlt",
    hasFaqSchema
      ? "FAQPage-Schema vorhanden – Inhalte sind als Frage-Antwort maschinenlesbar."
      : faqPages.length
        ? `${faqPages.length}/${n} Seiten mit FAQ-artigen Inhalten, aber ohne FAQPage-Schema.`
        : "Keine Frage-Antwort-Inhalte erkannt – für KI-Antworten fehlt zitierfähiges Format."
  );

  return card;
}

// ── Einstieg ─────────────────────────────────────────────────────────────

export function auditSite(outDir) {
  const pagesData = readJson(path.join(outDir, "pages.json"));
  const pages = [];

  for (const seite of pagesData.seiten || []) {
    const htmlFile = seite.html_file ? path.join(outDir, seite.html_file) : null;
    let stat = null;
    if (htmlFile && fs.existsSync(htmlFile)) stat = fs.statSync(htmlFile);
    if (!stat) {
      pages.push({ url: seite.url, verfuegbar: false, grund: "HTML-Datei nicht gefunden" });
      continue;
    }
    if (stat.size > MAX_HTML_BYTES) {
      pages.push({ url: seite.url, verfuegbar: false, grund: `HTML zu groß (${Math.round(stat.size / 1024)} kB)` });
      continue;
    }
    try {
      pages.push(auditPage(fs.readFileSync(htmlFile, "utf8"), seite.url));
    } catch (error) {
      pages.push({ url: seite.url, verfuegbar: false, grund: `nicht auswertbar: ${error.message}` });
    }
  }

  return {
    meta: {
      created_at: new Date().toISOString(),
      quelle_url: pagesData.quelle_url,
      pages_audited: pages.filter((p) => p.verfuegbar).length,
      pages_total: pages.length,
    },
    pages,
    scorecard: buildScorecard(pages),
  };
}
