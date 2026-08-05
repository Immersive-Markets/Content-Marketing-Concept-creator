/**
 * crawl.js — Stufe 1 der CI-Extraktions-Pipeline.
 *
 * Lädt die wichtigsten Seiten einer Firmenwebsite mit Playwright,
 * speichert HTML, Screenshots und bereinigte Texte, sammelt Assets
 * (Logo-Kandidaten, og:image, große Bilder, Favicon) auf JEDER
 * gecrawlten Seite (inkl. Auto-Scroll für Lazy-Loading) und extrahiert
 * deterministische Signale (CSS-Variablen, computed colors, Fonts)
 * nach raw-signals.json.
 *
 * Aufruf: node crawl.js https://firma.de
 */

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { collectSocialProfiles } from "./lib/social-links.js";
import { masseAusDatei } from "./lib/image-size.js";
import { bereiteKandidatenVor, waehleSeitenLLM } from "./lib/page-selection.js";

const MAX_PAGES_TOTAL = 14; // inkl. Homepage
const MAX_PRODUKT_PAGES = 8; // eigenes Kontingent für Leistungs-/Referenzseiten
const MAX_IMAGES_DOWNLOAD = 48;
/**
 * Bilder je Seite. Ohne diese Quote kapert eine einzelne Seite den Pool: bei
 * Echtermann kamen 12 von 21 Bildern von /kontakt/ (Händler-Icons). Mit jetzt
 * bis zu 14 statt 4 Seiten wäre das Missverhältnis noch deutlich größer.
 */
const MAX_IMAGES_PER_PAGE = 6;
const VIEWPORT = { width: 1440, height: 900 };
const NAV_TIMEOUT = 30_000;

/**
 * Pflichtseiten — deterministisch per Regex, ergänzt durch die Direkt-Probe.
 *
 * Leistungen und Referenzen stehen hier bewusst NICHT MEHR: die Pfad-Regex
 * trifft die Rubrikvokabel („/produkte/"), nicht den Sachbegriff
 * („/armaturen/"). Genau daran sind bei Echtermann alle sechs Produktseiten
 * gescheitert. Diese Auswahl übernimmt jetzt lib/page-selection.js.
 */
const PAGE_CATEGORIES = [
  { name: "ueber_uns", re: /ueber|über|about|unternehmen|firma|team|wir-/i, max: 1 },
  { name: "kontakt", re: /kontakt|contact/i, max: 1 },
  { name: "impressum", re: /impressum|imprint/i, max: 1 },
];

/**
 * Reine Notauswahl, wenn der LLM-Call ausfällt. Identisch zur früheren
 * Heuristik — sie ist schwach, aber besser als gar keine Angebotsseite. Ein
 * Lauf, der hierauf zurückfällt, wird in pages.json als `regex_fallback`
 * markiert und im QA-Report gemeldet.
 */
const FALLBACK_KATEGORIEN = [
  { name: "leistungen", re: /leistung|produkt|service|angebot|loesung|lösung|portfolio|sortiment/i, max: 4 },
  { name: "referenzen", re: /referenz|projekt|case/i, max: 2 },
];

// Cookie-Banner: erst ausblenden (kein Consent), dann versuchen, per
// Ablehnen-Button zu schließen. Deckt Usercentrics, Cookiebot, Borlabs,
// OneTrust, Complianz u.a. ab.
const COOKIE_HIDE_CSS = `
  #usercentrics-root, #usercentrics-cmp-ui,
  #CybotCookiebotDialog, #CybotCookiebotDialogBodyUnderlay,
  #BorlabsCookieBox, .BorlabsCookie, #BorlabsCookieBoxWidget,
  #onetrust-consent-sdk, #onetrust-banner-sdk,
  #cmplz-cookiebanner-container, .cmplz-cookiebanner,
  #cookiebanner, .cookie-banner, .cookie-notice, #cookie-notice,
  #cookie-law-info-bar, .cc-window, #hs-eu-cookie-confirmation,
  div[id*="cookie-consent" i], div[class*="cookieconsent" i] {
    display: none !important;
  }
`;

const COOKIE_DECLINE_SELECTORS = [
  '[data-testid="uc-deny-all-button"]',
  "#CybotCookiebotDialogBodyButtonDecline",
  "#onetrust-reject-all-handler",
  "#cmplz-deny", ".cmplz-deny",
  "a#CookieBoxSaveButton", // Borlabs: nur essenzielle speichern
  "#cookie_action_close_header_reject",
];

function slugify(str) {
  return str
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function dismissCookieBanner(page) {
  await page.addStyleTag({ content: COOKIE_HIDE_CSS }).catch(() => {});
  for (const sel of COOKIE_DECLINE_SELECTORS) {
    const el = page.locator(sel).first();
    if (await el.isVisible().catch(() => false)) {
      await el.click({ timeout: 2000 }).catch(() => {});
      return;
    }
  }
  const byText = page
    .getByRole("button", { name: /ablehnen|nur (essenzielle|notwendige|erforderliche)|reject all|decline/i })
    .first();
  if (await byText.isVisible().catch(() => false)) {
    await byText.click({ timeout: 2000 }).catch(() => {});
  }
}

async function gotoAndSettle(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(500);
  await dismissCookieBanner(page);
  await page.waitForTimeout(300);
}

/**
 * Einmal kontrolliert durch die Seite scrollen, damit Lazy-Loading-Bilder
 * (loading="lazy", IntersectionObserver) tatsächlich geladen werden.
 * Danach zurück nach oben.
 */
async function autoScrollForLazyImages(page) {
  await page.evaluate(async () => {
    const step = Math.max(400, Math.floor(innerHeight * 0.8));
    const maxY = Math.min(document.body.scrollHeight, 25_000);
    for (let y = 0; y <= maxY; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    window.scrollTo(0, 0);
  }).catch(() => {});
  await page.waitForTimeout(400);
}

/**
 * Sichtbaren Seitentext lesen.
 *
 * WICHTIG: Die Extraktion läuft auf dem LIVE-DOM, nicht auf einem Klon.
 * `innerText` eines abgekoppelten Klons hat kein Layout und verhält sich wie
 * `textContent` — ausgeblendete Elemente (Cookie-Banner, geschlossene Menüs,
 * Sprachumschalter) landen dann trotz `display:none` im Text und fressen das
 * Zeichenbudget der Extraktions-Calls auf. Die Seite wird nach dem Auslesen
 * ohnehin verlassen, das Entfernen der Noise-Knoten ist daher unkritisch.
 */
async function extractPageText(page) {
  return page.evaluate((hideCss) => {
    document.querySelectorAll("script, style, noscript, svg, iframe").forEach((el) => el.remove());
    // Consent-Container hart entfernen: manche CMPs rendern ihren Text
    // außerhalb des per CSS ausgeblendeten Dialogs erneut.
    const consentSelectors = hideCss
      .split("{")[0]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const sel of consentSelectors) {
      document.querySelectorAll(sel).forEach((el) => el.remove());
    }
    return (document.body.innerText || "")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }, COOKIE_HIDE_CSS);
}

/** Deterministische Signale — geht NICHT ans LLM als Fließtext, sondern als raw_signals. */
async function extractRawSignals(page) {
  return page.evaluate(() => {
    // CSS Custom Properties mit Farb-Bezug
    const styles = getComputedStyle(document.documentElement);
    const cssVariables = {};
    for (const sheet of document.styleSheets) {
      try {
        for (const rule of sheet.cssRules) {
          if (rule.style) {
            for (const prop of rule.style) {
              if (prop.startsWith("--") && /color|primary|secondary|accent|brand|background/i.test(prop)) {
                const val = styles.getPropertyValue(prop).trim();
                if (val) cssVariables[prop] = val;
              }
            }
          }
        }
      } catch { /* cross-origin sheets überspringen */ }
    }

    // Häufigste computed colors von Buttons, Links, Headern
    const computedColors = {};
    document
      .querySelectorAll('a, button, h1, h2, header, footer, [class*="btn" i], [class*="button" i]')
      .forEach((el) => {
        const c = getComputedStyle(el);
        [c.color, c.backgroundColor].forEach((v) => {
          if (v && v !== "rgba(0, 0, 0, 0)" && v !== "transparent") {
            computedColors[v] = (computedColors[v] || 0) + 1;
          }
        });
      });
    const computedColorsTop = Object.fromEntries(
      Object.entries(computedColors).sort((a, b) => b[1] - a[1]).slice(0, 25)
    );

    // Fonts pro Element-Typ
    const fonts = new Set();
    ["h1", "h2", "h3", "p", "body", "a", "button"].forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) =>
        fonts.add(el.tagName.toLowerCase() + ": " + getComputedStyle(el).fontFamily)
      );
    });

    // Font-Quellen (Google Fonts Links, @font-face)
    const fontSources = new Set();
    document
      .querySelectorAll('link[rel="stylesheet"][href*="font" i]')
      .forEach((l) => fontSources.add(l.href));
    for (const sheet of document.styleSheets) {
      try {
        for (const rule of sheet.cssRules) {
          if (rule instanceof CSSFontFaceRule) {
            const fam = rule.style.getPropertyValue("font-family");
            const src = (rule.style.getPropertyValue("src") || "").slice(0, 200);
            fontSources.add(`@font-face ${fam} | ${src}`);
          }
        }
      } catch { /* cross-origin */ }
    }

    return {
      css_variables: cssVariables,
      computed_colors_top: computedColorsTop,
      font_families: [...fonts],
      font_sources: [...fontSources],
      meta_theme_color: document.querySelector('meta[name="theme-color"]')?.content || null,
      og_image: document.querySelector('meta[property="og:image"]')?.content || null,
      title: document.title,
      meta_description: document.querySelector('meta[name="description"]')?.content || null,
      lang: document.documentElement.lang || null,
    };
  });
}

/**
 * Externe Links auf Social-Plattformen der aktuellen Seite. Die eigentliche
 * Bewertung (Profil vs. Share-Button) passiert in lib/social-links.js —
 * hier wird nur grob vorgefiltert, damit die Payload klein bleibt.
 */
async function collectSocialHrefs(page) {
  return page.evaluate(() => {
    const treffer = new Set();
    document.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href") || "";
      if (!/linkedin|instagram|facebook|youtube|youtu\.be|xing|tiktok/i.test(href)) return;
      try {
        treffer.add(new URL(href, location.href).href);
      } catch { /* unbrauchbare href überspringen */ }
    });
    return [...treffer];
  });
}

/** Asset-URLs + Metadaten auf der aktuellen Seite einsammeln. */
async function collectPageAssets(page) {
  return page.evaluate(async () => {
    const abs = (u) => {
      if (!u) return null;
      try { return new URL(u, location.href).href; } catch { return null; }
    };

    // Maße direkt aus dem Live-DOM: naturalWidth/-Height löst Chromium auch für
    // SVG korrekt auf (width/height-Attribut, sonst viewBox). Ohne diese Maße
    // lässt sich später die Wortmarke (breit) nicht vom Icon (quadratisch)
    // unterscheiden — genau daran hing die Logo-Fehlauswahl.
    const logoCandidates = [];
    const seenLogos = new Set();
    document
      .querySelectorAll('img[src*="logo" i], img[alt*="logo" i], header img, .logo img, [class*="logo" i] img, a[href="/"] img')
      .forEach((img) => {
        const u = abs(img.currentSrc || img.src);
        if (u && !seenLogos.has(u)) {
          seenLogos.add(u);
          logoCandidates.push({
            url: u,
            alt: img.alt?.trim() || null,
            breite: img.naturalWidth || null,
            hoehe: img.naturalHeight || null,
          });
        }
      });

    // Manche Seiten haben im Header überhaupt kein <img>, sondern ein Inline-SVG,
    // das per <use> in eine Sprite-Datei zeigt:
    //   <a href="/de/"><svg><use xlink:href="…/sprite.svg#logo-colored"></svg></a>
    // Der Selektor oben findet dann nichts und das ganze Marketingpaket bleibt
    // ohne Logo. Gesucht wird deshalb zusätzlich das SVG im „zur Startseite“-Link
    // — und bewusst NUR dort: `header svg` oder `.logo svg` würden Menü-Icons und
    // Partnerlogos als Firmenlogo mit einsammeln.
    const istStartseitenLink = (a) => {
      const roh = (a.getAttribute("href") || "").trim();
      // Reine Sprungmarken zeigen auf den aktuellen Pfad — auf der Startseite
      // sähe jeder "#"-Link (Suche, Menü) sonst wie der Logo-Link aus.
      if (!roh || roh.startsWith("#") || /^javascript:/i.test(roh)) return false;
      let ziel;
      try { ziel = new URL(roh, location.href); } catch { return false; }
      if (ziel.origin !== location.origin) return false;
      const segmente = ziel.pathname.split("/").filter(Boolean);
      // "/" oder Root mit einem einzelnen Sprachsegment ("/de/", "/en-us/").
      return segmente.length === 0 ||
        (segmente.length === 1 && /^[a-z]{2}(-[a-z]{2})?$/i.test(segmente[0]));
    };

    // Aus der Sprite-Datei dürfen nur nicht-zeichnende Hilfsknoten mitkommen:
    // Verläufe, Masken und <style> werden aus dem Symbol per url(#id) bzw. per
    // Klasse referenziert und fehlten in der Einzeldatei sonst.
    const HILFSKNOTEN = /^(style|lineargradient|radialgradient|clippath|mask|pattern|filter)$/i;
    // XMLSerializer statt outerHTML: nur er schreibt das xmlns-Attribut, ohne
    // das eine gespeicherte .svg-Datei nicht rendert.
    const serialisiere = (knoten) => new XMLSerializer().serializeToString(knoten);

    /**
     * Baut aus dem Header-SVG eine eigenständige, renderfähige SVG-Datei.
     * Die Sprite-Datei direkt zu speichern hilft nicht: <symbol>-Inhalte sind
     * unsichtbar, solange sie niemand per <use> aufruft.
     */
    const eigenstaendigesSvg = async (svg) => {
      const use = svg.querySelector("use");
      const ref = use?.getAttribute("href") || use?.getAttribute("xlink:href") || "";
      const [datei, id] = ref.split("#");
      // Kein <use>-Verweis: das Markup ist schon vollständig.
      if (!id) return { markup: serialisiere(svg), quelle: null };

      let wurzel = document.documentElement; // <use href="#id"> — Symbol steht auf der Seite
      let quelle = null;
      if (datei) {
        const spriteUrl = abs(datei);
        if (!spriteUrl) return null;
        try {
          const res = await fetch(spriteUrl, { credentials: "same-origin" });
          if (!res.ok) return null;
          const doc = new DOMParser().parseFromString(await res.text(), "image/svg+xml");
          if (doc.querySelector("parsererror")) return null;
          wurzel = doc.documentElement;
          quelle = `${spriteUrl}#${id}`;
        } catch { return null; }
      }

      const symbol = wurzel.querySelector(`[id="${CSS.escape(id)}"]`);
      if (!symbol) return null;
      const inhalt = [...symbol.childNodes].map(serialisiere).join("");
      if (!inhalt.trim()) return null;
      const viewBox = symbol.getAttribute("viewBox") || svg.getAttribute("viewBox");
      const hilfen = [...wurzel.children]
        .flatMap((el) => (el.tagName.toLowerCase() === "defs" ? [...el.children] : [el]))
        .filter((el) => HILFSKNOTEN.test(el.tagName))
        .map(serialisiere)
        .join("");
      return {
        markup:
          '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"' +
          `${viewBox ? ` viewBox="${viewBox}"` : ""}>${hilfen}${inhalt}</svg>`,
        quelle,
      };
    };

    const svgLogoCandidates = [];
    for (const a of document.querySelectorAll("a[href]")) {
      if (svgLogoCandidates.length) break; // der erste Startseiten-Link ist der Kopf-Link
      if (!istStartseitenLink(a)) continue;
      const svg = a.querySelector("svg");
      if (!svg) continue;
      const gebaut = await eigenstaendigesSvg(svg);
      if (!gebaut) continue;
      svgLogoCandidates.push({
        svgMarkup: gebaut.markup,
        quelle_url: gebaut.quelle,
        alt: (a.getAttribute("aria-label") || svg.querySelector("title")?.textContent || "").trim() || null,
      });
    }

    /**
     * Größte verfügbare Variante statt der fürs Layout gerenderten.
     *
     * `naturalWidth` meldet die Auflösung, die der Browser aus dem srcset
     * ausgewählt hat — bei Echtermann 600×400. Das Original steht im selben
     * srcset mit 1200w (0,96 MP) und lag damit weit über der Pool-Schwelle,
     * an der die 600×400-Variante mit 0,24 MP gescheitert ist. Betroffen waren
     * u.a. das Teamfoto und das Firmengebäude von 1933. WordPress liefert so
     * ziemlich jedes Bild aus, das Muster ist also der Normalfall.
     *
     * Die Höhe wird über das Seitenverhältnis hochgerechnet; exakt gemessen
     * wird nach dem Download per masseAusDatei().
     */
    const besteQuelle = (img) => {
      const aktuellUrl = abs(img.currentSrc || img.src);
      const aktuell = { url: aktuellUrl, breite: img.naturalWidth || 0, hoehe: img.naturalHeight || 0 };

      // srcset des <img> und aller <source> eines umgebenden <picture>.
      const rohSets = [img.getAttribute("srcset") || ""];
      const picture = img.closest("picture");
      if (picture) {
        picture.querySelectorAll("source[srcset]").forEach((s) => rohSets.push(s.getAttribute("srcset") || ""));
      }

      let beste = null;
      for (const roh of rohSets) {
        for (const eintrag of roh.split(",")) {
          const teile = eintrag.trim().split(/\s+/);
          const url = abs(teile[0]);
          const treffer = /^(\d+)w$/.exec(teile[1] || "");
          if (!url || !treffer) continue;
          const breite = Number(treffer[1]);
          if (!beste || breite > beste.breite) beste = { url, breite };
        }
      }

      if (!beste || beste.breite <= aktuell.breite) return aktuell;
      const verhaeltnis = aktuell.breite > 0 ? aktuell.hoehe / aktuell.breite : 0;
      return {
        url: beste.url,
        breite: beste.breite,
        hoehe: verhaeltnis ? Math.round(beste.breite * verhaeltnis) : 0,
      };
    };

    const images = [];
    const seenImages = new Set();
    document.querySelectorAll("img").forEach((img) => {
      // Gate weiterhin auf der gerenderten Variante: ein Tracking-Pixel bleibt
      // ein Pixel, egal was im srcset steht.
      if (img.naturalWidth <= 200 || img.naturalHeight <= 200) return;
      const quelle = besteQuelle(img);
      const u = quelle.url;
      if (!u || seenImages.has(u)) return;
      if (/\/(icons?|flags?)\/|pixel|tracking|captcha|\.svg\?rev/i.test(u)) return;
      seenImages.add(u);
      images.push({
        url: u,
        alt: img.alt?.trim() || null,
        breite: quelle.breite || null,
        hoehe: quelle.hoehe || null,
      });
    });

    const ogImage = abs(document.querySelector('meta[property="og:image"]')?.content);
    const favicon = abs(document.querySelector('link[rel~="icon"]')?.href) || abs("/favicon.ico");

    return {
      logoCandidates: logoCandidates.slice(0, 8),
      svgLogoCandidates,
      images: images.slice(0, 25),
      ogImage,
      favicon,
    };
  });
}

/** Interne Links (Pfad-dedupliziert) für die Seitenauswahl. */
async function collectInternalLinks(page) {
  return page.evaluate(() => {
    const origin = location.origin;
    const paths = new Set();
    document.querySelectorAll("a[href]").forEach((a) => {
      try {
        const u = new URL(a.getAttribute("href"), location.href);
        if (u.origin !== origin) return;
        if (/\.(pdf|jpg|jpeg|png|zip|docx?|xlsx?)$/i.test(u.pathname)) return;
        u.hash = "";
        u.search = "";
        if (u.pathname !== "/") paths.add(u.href);
      } catch { /* ignore */ }
    });
    return [...paths];
  });
}

const SITEMAP_LOC_RE = /<loc>\s*(.*?)\s*<\/loc>/g;
const MAX_SUB_SITEMAPS = 3;
// Shop-Sitemaps listen zuerst Artikel/Kategorien — CMS-Seiten (Impressum,
// Über uns) stehen, wenn überhaupt, in einer eigenen Unter-Sitemap.
//
// Wird auf den DATEINAMEN angewandt, nicht auf die volle URL: jede
// Sub-Sitemap-URL enthält das Wort "sitemap" und damit "site", womit der Filter
// ausnahmslos alles traf und die Sortierung ein No-Op war. Das Suffix
// "-sitemap" wird vorher entfernt, sonst matcht "site" weiterhin immer.
const SITEMAP_CONTENT_HINT = /(page|content|cms|custom|main|index)/i;

/** Dateiname einer Sitemap-URL ohne "-sitemap"/".xml" — Basis für den Hint. */
function sitemapKennung(loc) {
  try {
    return new URL(loc).pathname.split("/").pop()
      .replace(/\.xml$/i, "")
      .replace(/[-_]?sitemap[-_]?/gi, "");
  } catch {
    return "";
  }
}

async function fetchXmlLocs(context, url) {
  try {
    const res = await context.request.get(url, { timeout: 8000 });
    if (!res.ok()) return [];
    return [...(await res.text()).matchAll(SITEMAP_LOC_RE)].map((m) => m[1]);
  } catch {
    return [];
  }
}

async function fetchSitemapUrls(context, origin) {
  const urls = [];
  const locs = await fetchXmlLocs(context, `${origin}/sitemap.xml`);
  if (!locs.length) return urls;

  let pageLocs = locs;
  // Sitemap-Index: mehrere Unter-Sitemaps nachladen. Nur die erste zu lesen
  // hat bei Shops dazu geführt, dass ausschließlich Artikel-URLs ankamen und
  // Impressum/Über uns nie gecrawlt wurden.
  if (locs.every((l) => l.endsWith(".xml"))) {
    const ordered = [
      ...locs.filter((l) => SITEMAP_CONTENT_HINT.test(sitemapKennung(l))),
      ...locs.filter((l) => !SITEMAP_CONTENT_HINT.test(sitemapKennung(l))),
    ].slice(0, MAX_SUB_SITEMAPS);
    pageLocs = (await Promise.all(ordered.map((l) => fetchXmlLocs(context, l)))).flat();
  }

  for (const l of pageLocs) {
    try {
      const u = new URL(l);
      if (u.origin === origin) urls.push(u.href);
    } catch { /* ignore */ }
  }
  return urls;
}

/**
 * Direkt-Probe für Pflichtseiten, die weder in der Navigation noch in der
 * Sitemap auftauchen (häufig bei Shop-Systemen mit CMS-Seiten außerhalb der
 * Sitemap). Nur für Kategorien, die die Auswahl nicht abdecken konnte.
 */
const WELL_KNOWN_PATHS = {
  impressum: ["/impressum", "/de/impressum", "/impressum.html", "/imprint"],
  kontakt: ["/kontakt", "/de/kontakt", "/kontakt.html", "/contact"],
  ueber_uns: ["/ueber-uns", "/de/ueber-uns", "/unternehmen", "/about", "/about-us"],
};

async function probeWellKnownPages(context, origin, missingCategories) {
  const found = [];
  for (const cat of missingCategories) {
    for (const p of WELL_KNOWN_PATHS[cat] || []) {
      try {
        const res = await context.request.get(`${origin}${p}`, { timeout: 8000 });
        if (res.ok() && (res.headers()["content-type"] || "").includes("text/html")) {
          found.push(`${origin}${p}`);
          break;
        }
      } catch { /* nächster Kandidat */ }
    }
  }
  return found;
}

/**
 * Regex-Auswahl über eine Kategorienliste. Gibt `[{url, kategorie}]` zurück —
 * die Kategorie wird ab hier MITGEFÜHRT statt später neu geraten.
 *
 * `ausschluss` sind bereits vergebene Pfade (Homepage, vorherige Runde).
 */
function selectByCategories(candidateUrls, kategorien, ausschluss = new Set(), limit = Infinity) {
  const gewaehlt = [];
  const seen = new Set(ausschluss);

  for (const cat of kategorien) {
    let taken = 0;
    for (const url of candidateUrls) {
      if (taken >= cat.max || gewaehlt.length >= limit) break;
      let u;
      try { u = new URL(url); } catch { continue; }
      if (seen.has(u.pathname)) continue;
      // Kurze Pfade bevorzugen (Hauptseiten statt tiefer Detailseiten)
      if (cat.re.test(u.pathname) && u.pathname.split("/").filter(Boolean).length <= 3) {
        gewaehlt.push({ url, kategorie: cat.name });
        seen.add(u.pathname);
        taken++;
      }
    }
  }
  return gewaehlt;
}

/** Welche Kategorien deckt eine Auswahl ab? (Homepage zählt nicht mit) */
function coveredCategories(seiten) {
  return new Set(seiten.filter((s) => s.kategorie !== "homepage").map((s) => s.kategorie));
}

function extFromUrlOrType(url, contentType) {
  const byType = {
    "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
    "image/svg+xml": ".svg", "image/gif": ".gif", "image/x-icon": ".ico",
    "image/vnd.microsoft.icon": ".ico", "image/avif": ".avif",
  };
  if (contentType && byType[contentType.split(";")[0].trim()]) {
    return byType[contentType.split(";")[0].trim()];
  }
  const m = new URL(url).pathname.match(/\.(png|jpe?g|webp|svg|gif|ico|avif)$/i);
  return m ? `.${m[1].toLowerCase()}` : ".bin";
}

async function downloadAsset(context, url, destDir, baseName) {
  try {
    const res = await context.request.get(url, { timeout: 15_000 });
    if (!res.ok()) return null;
    const buf = await res.body();
    if (buf.length < 100 || buf.length > 15 * 1024 * 1024) return null;
    const file = path.join(destDir, baseName + extFromUrlOrType(url, res.headers()["content-type"]));
    fs.writeFileSync(file, buf);
    return file;
  } catch {
    return null;
  }
}

/**
 * Größenparameter von CMS-Bildproxys.
 *
 * Zweite Ausprägung desselben Problems wie srcset: Hydrokomp (HubSpot) liefert
 * `…/100-4_Kupplungssysteme.png?width=440&height=576` aus und führt im srcset
 * KEINE Breitendeskriptoren — die srcset-Auswahl greift dort also nicht. Ohne
 * die Größenparameter liefert derselbe Pfad das Original:
 *   ?width=440 → 440×440 · ?width=1600 → 600×600 · ohne → 600×600
 * (Proxys skalieren nicht hoch, die Obergrenze ist immer das Original.)
 * Betroffen waren 33 von 43 Bildern; dasselbe Muster haben Shopify, imgix,
 * Cloudinary und WordPress-Plugins mit `?w=`.
 *
 * Es werden NUR Größenparameter angefasst — Identitäts- oder Signaturparameter
 * bleiben stehen, sonst bricht der Abruf bei signierten CDN-URLs.
 *
 * Angefragt wird die Breite NICHT unbegrenzt, sondern gedeckelt: die Anthropic-
 * API weist Bilder über 2000 px Kantenlänge in Multi-Image-Requests mit HTTP 400
 * ab, und der Vision-Katalog schickt bis zu 30 Bilder auf einmal. Ohne Deckel
 * zog dieser Fix Hydrokomps 6560×4373-Pressefotos und ließ den kompletten Lauf
 * scheitern. `?width=2000` liefert 2000×1333 — und bei kleineren Originalen
 * unverändert das Original, weil Proxys nicht hochskalieren.
 */
const MAX_BILD_KANTE = 2000;
const BREITEN_PARAMS = /^(width|w|maxwidth)$/i;
const ANDERE_GROESSEN_PARAMS = /^(height|h|maxheight|size|resize|fit|crop|scale|dpr|length)$/i;

function originalBildUrl(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  const keys = [...u.searchParams.keys()];
  const breitenKey = keys.find((k) => BREITEN_PARAMS.test(k));
  if (!breitenKey && !keys.some((k) => ANDERE_GROESSEN_PARAMS.test(k))) return null;

  // Höhe/Crop raus (die würden das Seitenverhältnis erzwingen), Breite hoch.
  for (const k of keys) if (ANDERE_GROESSEN_PARAMS.test(k)) u.searchParams.delete(k);
  if (breitenKey) u.searchParams.set(breitenKey, String(MAX_BILD_KANTE));

  return u.href === rawUrl ? null : u.href;
}

/**
 * Bild laden — nach Möglichkeit in Originalauflösung.
 *
 * Die parameterfreie Variante wird nur übernommen, wenn sie tatsächlich
 * mindestens so groß ist wie die ausgelieferte. Manche CDNs liefern unter der
 * nackten URL einen Platzhalter oder ein Thumbnail; und eine signierte URL
 * ohne Parameter antwortet mit 403. Beide Fälle fallen still auf die
 * ausgelieferte Variante zurück, statt das Bild zu verlieren.
 */
async function downloadBild(context, imgUrl, destDir, baseName, meta) {
  const original = originalBildUrl(imgUrl);
  if (original) {
    const kandidat = await downloadAsset(context, original, destDir, baseName);
    if (kandidat) {
      const masse = masseAusDatei(kandidat);
      if ((masse.breite ?? 0) >= (meta.breite ?? 0)) {
        return { file: kandidat, quelle_url: original };
      }
    }
  }
  const file = await downloadAsset(context, imgUrl, destDir, baseName);
  return file ? { file, quelle_url: imgUrl } : null;
}

async function vibrantPalette(imagePath) {
  try {
    const { Vibrant } = await import("node-vibrant/node");
    const palette = await Vibrant.from(imagePath).getPalette();
    return Object.fromEntries(
      Object.entries(palette)
        .filter(([, swatch]) => swatch)
        .map(([name, swatch]) => [name, swatch.hex])
    );
  } catch (err) {
    return { _error: `node-vibrant fehlgeschlagen: ${err.message}` };
  }
}

export async function crawl(startUrl, outputRoot = "output") {
  const url = new URL(startUrl.startsWith("http") ? startUrl : `https://${startUrl}`);
  const slug = slugify(url.hostname);
  const outDir = ensureDir(path.join(outputRoot, slug));
  const htmlDir = ensureDir(path.join(outDir, "html"));
  const screenshotDir = ensureDir(path.join(outDir, "assets", "screenshots"));
  const logoDir = ensureDir(path.join(outDir, "assets", "logo"));
  const bilderDir = ensureDir(path.join(outDir, "assets", "bilder"));

  console.log(`▶ Crawle ${url.href} → ${outDir}`);

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: VIEWPORT,
    locale: "de-DE",
    // Auch Websites mit TLS-Fehlkonfiguration analysieren können (nur Lesen öffentlicher Inhalte)
    ignoreHTTPSErrors: true,
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 CIProfileBot/1.0",
  });
  const page = await context.newPage();

  // Asset-Akkumulatoren über alle Seiten (URL-dedupliziert)
  const collectedLogos = new Map();  // url -> { alt, breite, hoehe, quelle_seite }
  // Header-SVGs haben keine eigene Bild-URL — dedupliziert wird über das Markup.
  const collectedSvgLogos = new Map(); // markup -> { alt, quelle_url, quelle_seite }
  const collectedImages = new Map(); // url -> { alt, breite, hoehe, quelle_seite }
  let favicon = null;

  const mergePageAssets = (pageAssets, pageUrl) => {
    for (const cand of pageAssets.svgLogoCandidates ?? []) {
      if (!collectedSvgLogos.has(cand.svgMarkup)) {
        collectedSvgLogos.set(cand.svgMarkup, {
          alt: cand.alt,
          // Ohne Sprite-Datei gibt es keine Asset-URL: dann die Seite selbst
          // nennen, damit der Eintrag nachvollziehbar bleibt.
          quelle_url: cand.quelle_url ?? `${pageUrl}#header-logo-svg`,
          quelle_seite: pageUrl,
        });
      }
    }
    for (const cand of pageAssets.logoCandidates) {
      if (!collectedLogos.has(cand.url)) {
        collectedLogos.set(cand.url, {
          alt: cand.alt,
          breite: cand.breite,
          hoehe: cand.hoehe,
          quelle_seite: pageUrl,
        });
      }
    }
    for (const img of pageAssets.images) {
      if (!collectedImages.has(img.url)) {
        collectedImages.set(img.url, {
          alt: img.alt,
          breite: img.breite,
          hoehe: img.hoehe,
          quelle_seite: pageUrl,
        });
      }
    }
    if (pageAssets.ogImage && !collectedImages.has(pageAssets.ogImage)) {
      collectedImages.set(pageAssets.ogImage, {
        alt: null, breite: null, hoehe: null, quelle_seite: pageUrl,
      });
    }
    if (!favicon && pageAssets.favicon) favicon = pageAssets.favicon;
  };

  try {
    // ── Homepage laden, LLM-Screenshots + Signale + Assets einsammeln ──
    await gotoAndSettle(page, url.href);

    const llmShots = [];
    const shotTop = path.join(screenshotDir, "llm-01-home-top.png");
    await page.screenshot({ path: shotTop });
    llmShots.push(shotTop);

    await page.evaluate(() => window.scrollTo(0, Math.min(document.body.scrollHeight / 2, innerHeight * 2)));
    await page.waitForTimeout(800);
    const shotMid = path.join(screenshotDir, "llm-02-home-mitte.png");
    await page.screenshot({ path: shotMid });
    llmShots.push(shotMid);

    // Lazy-Loading triggern, dann Signale + Assets + Links einsammeln
    await autoScrollForLazyImages(page);
    const rawSignals = await extractRawSignals(page);
    mergePageAssets(await collectPageAssets(page), url.href);
    const internalLinks = await collectInternalLinks(page);
    const sitemapUrls = await fetchSitemapUrls(context, url.origin);

    // ── Seitenauswahl ──
    // Interne Links ZUERST: Impressum/Kontakt hängen fast immer im Footer,
    // während Shop-Sitemaps oft nur Artikel- und Kategorie-URLs listen.
    // Die Sitemap ergänzt, sie ersetzt die Navigation nicht mehr.
    let candidates = [...new Set([...internalLinks, ...sitemapUrls])];
    const homepagePfad = new URL(url.href).pathname;

    // Schritt 1 — Pflichtseiten deterministisch (Regex + Direkt-Probe).
    let pflicht = selectByCategories(candidates, PAGE_CATEGORIES, new Set([homepagePfad]));
    const missing = ["impressum", "kontakt", "ueber_uns"].filter(
      (c) => !coveredCategories(pflicht).has(c)
    );
    if (missing.length) {
      const probed = await probeWellKnownPages(context, url.origin, missing);
      if (probed.length) {
        console.log(`  Direkt-Probe fand: ${probed.join(", ")}`);
        candidates = [...new Set([...probed, ...candidates])];
        pflicht = selectByCategories(candidates, PAGE_CATEGORIES, new Set([homepagePfad]));
      }
    }

    // Schritt 2 — Angebots- und Referenzseiten per LLM. Die Pfad-Regex trifft
    // hier die Rubrikvokabel statt den Sachbegriff; genau daran sind bei
    // Echtermann alle sechs Produktseiten gescheitert.
    const belegt = new Set([homepagePfad, ...pflicht.map((s) => new URL(s.url).pathname)]);
    const nichtBelegt = (c) => {
      try { return !belegt.has(new URL(c).pathname); } catch { return false; }
    };
    const llmKandidaten = bereiteKandidatenVor(candidates.filter(nichtBelegt), url.href);

    let auswahlMethode = "llm";
    let kuer = [];
    if (llmKandidaten.length) {
      const restBudget = Math.min(MAX_PRODUKT_PAGES, MAX_PAGES_TOTAL - 1 - pflicht.length);
      try {
        kuer = await waehleSeitenLLM(llmKandidaten, { firma: url.hostname, maxSeiten: restBudget });
      } catch (error) {
        // Ein Wiederholungsversuch — analog zu validatedCall() in generate.js.
        console.warn(`  ⚠ Seitenauswahl-Call fehlgeschlagen (${error.message}) – ein Wiederholungsversuch.`);
        try {
          kuer = await waehleSeitenLLM(llmKandidaten, { firma: url.hostname, maxSeiten: restBudget });
        } catch (zweiter) {
          // Kein STILLER Fallback: die Notauswahl greift, wird aber in
          // pages.json markiert und landet im QA-Report.
          console.warn(`  ⚠ Seitenauswahl-Call erneut fehlgeschlagen (${zweiter.message}) – Notauswahl per Regex.`);
          auswahlMethode = "regex_fallback";
          kuer = selectByCategories(candidates, FALLBACK_KATEGORIEN, belegt, restBudget);
        }
      }
    }

    const auswahl = [
      { url: url.href, kategorie: "homepage" },
      ...pflicht,
      ...kuer.slice(0, MAX_PAGES_TOTAL - 1 - pflicht.length),
    ];
    const pageUrls = auswahl.map((s) => s.url);
    const covered = coveredCategories(auswahl);

    console.log(`  Seitenauswahl (${auswahl.length}, Methode: ${auswahlMethode}):`);
    for (const s of auswahl) console.log(`    [${s.kategorie}] ${s.url}`);

    // Fehlende Kategorien werden gesammelt statt nur geloggt: die Warnung
    // "Keine leistungen-Seite gefunden" WURDE beim Echtermann-Lauf ausgegeben
    // und ging im Scrollback unter, weil sie den QA-Report nie erreicht hat.
    const datenluecken = [];
    for (const cat of ["impressum", "kontakt", "ueber_uns"]) {
      if (!covered.has(cat)) {
        datenluecken.push(`Keine ${cat}-Seite gefunden — Firmendaten bleiben dünn.`);
      }
    }
    if (!covered.has("leistungen")) {
      datenluecken.push(
        "Keine Produkt-/Leistungsseite identifiziert — der Produktkatalog wird nur aus der Homepage abgeleitet und ist ungeprüft."
      );
    }
    if (auswahlMethode === "regex_fallback") {
      datenluecken.push(
        "Seitenauswahl per Notauswahl (Regex) statt per LLM — Angebotsseiten mit Sachbegriff-URLs wurden womöglich übersehen."
      );
    }
    for (const luecke of datenluecken) console.warn(`  ⚠ ${luecke}`);

    // ── Alle Seiten crawlen: HTML, Fullpage-Screenshot, Text, Assets ──
    const pages = [];
    const socialHrefs = [];
    let subpageShotTaken = false;
    for (let i = 0; i < auswahl.length; i++) {
      const { url: pageUrl, kategorie } = auswahl[i];
      try {
        if (i > 0) {
          await gotoAndSettle(page, pageUrl);
          await autoScrollForLazyImages(page);
        }

        const pathSlug = slugify(new URL(pageUrl).pathname) || "home";
        const htmlFile = path.join(htmlDir, `${String(i).padStart(2, "0")}-${pathSlug}.html`);
        fs.writeFileSync(htmlFile, await page.content());

        const fullShot = path.join(screenshotDir, `${String(i).padStart(2, "0")}-${pathSlug}-full.png`);
        await page.screenshot({ path: fullShot, fullPage: true }).catch(() => {});

        // Eine Unterseiten-Ansicht für den Visual-Identity-Call
        if (i > 0 && !subpageShotTaken) {
          const subShot = path.join(screenshotDir, "llm-03-unterseite.png");
          await page.screenshot({ path: subShot });
          llmShots.push(subShot);
          subpageShotTaken = true;
        }

        // Assets VOR der Textextraktion einsammeln — extractPageText räumt
        // Noise-Knoten aus dem Live-DOM.
        if (i > 0) mergePageAssets(await collectPageAssets(page), pageUrl);
        // Social-Links VOR extractPageText: die Textextraktion räumt Footer-
        // und Noise-Knoten aus dem Live-DOM, dort hängen genau diese Links.
        for (const href of await collectSocialHrefs(page)) socialHrefs.push({ href, seite: pageUrl });
        const text = await extractPageText(page);
        // Die Kategorie wandert MIT in pages.json. Ohne sie leitet lib/pages.js
        // sie erneut aus der Pfad-Regex ab — "/armaturen/" wäre dort "sonstige"
        // und bekäme im Produkt-Extract null Zeichenbudget.
        pages.push({ url: pageUrl, kategorie, html_file: path.relative(outDir, htmlFile), text });
        console.log(`  ✓ ${pageUrl} (${text.length} Zeichen Text)`);
      } catch (err) {
        console.warn(`  ✗ ${pageUrl}: ${err.message}`);
      }
    }

    // ── Assets herunterladen ──
    const assets = { logo: [], favicon: null, bilder: [], screenshots: [] };

    // Logos als Objekte mit Quell-URL und Maßen — ohne das Mapping URL→Datei
    // kann derive.js die vom LLM erkannte primaer_url keiner Datei zuordnen.
    let logoNr = 0;

    // Das Header-SVG zuerst: es stammt aus dem „zur Startseite“-Link und ist
    // damit die verlässlichste Quelle. Vor den <img>-Kandidaten, damit auch die
    // letzte Stufe von resolveLogo() (erstes Asset) das echte Logo trifft.
    // Kein Download nötig — das Markup steht schon fest.
    for (const [markup, meta] of [...collectedSvgLogos].slice(0, 2)) {
      const f = path.join(logoDir, `logo-${++logoNr}.svg`);
      fs.writeFileSync(f, markup);
      const ausDatei = masseAusDatei(f);
      assets.logo.push({
        pfad: path.relative(outDir, f),
        quelle_url: meta.quelle_url,
        quelle_seite: meta.quelle_seite,
        alt_text: meta.alt,
        breite: ausDatei.breite,
        hoehe: ausDatei.hoehe,
        rolle: "logo",
      });
    }

    const logoUrls = [...collectedLogos.keys()].slice(0, 8);
    for (const url of logoUrls) {
      const meta = collectedLogos.get(url);
      const f = await downloadAsset(context, url, logoDir, `logo-${logoNr + 1}`);
      if (f) {
        logoNr++;
        // Maße aus der Datei schlagen die DOM-Werte: Chromium meldet für SVG
        // ohne width/height pauschal 150x150, womit eine 195x34-Wortmarke
        // quadratisch aussähe und der Wortmarken-Heuristik entginge.
        const ausDatei = masseAusDatei(f);
        assets.logo.push({
          pfad: path.relative(outDir, f),
          quelle_url: url,
          quelle_seite: meta.quelle_seite,
          alt_text: meta.alt,
          breite: ausDatei.breite ?? meta.breite,
          hoehe: ausDatei.hoehe ?? meta.hoehe,
          rolle: "logo",
        });
      }
    }
    if (favicon) {
      const f = await downloadAsset(context, favicon, logoDir, "favicon");
      if (f) assets.favicon = path.relative(outDir, f);
    }

    /**
     * Bildauswahl: Quote je Seite, danach nach Seitentyp gestaffelt.
     *
     * Rein globale Flächensortierung ließ eine einzelne Seite den Pool kapern —
     * bei Echtermann stellte /kontakt/ 12 von 21 Bildern (Händler-Icons in
     * 256×256), während die Produktseiten gar nicht erst gecrawlt wurden. Mit
     * bis zu 14 Seiten braucht es beides: eine Obergrenze je Seite und einen
     * Vorrang für die Seiten, auf denen die Motive liegen.
     */
    const KATEGORIE_RANG = {
      leistungen: 0, referenzen: 1, homepage: 2, ueber_uns: 3,
      sonstige: 4, kontakt: 5, impressum: 6,
    };
    const rangDerSeite = new Map(auswahl.map((s) => [s.url, KATEGORIE_RANG[s.kategorie] ?? 4]));
    const flaeche = (m) => (m.breite && m.hoehe ? m.breite * m.hoehe : 1200 * 630);

    const proSeite = new Map();
    for (const [imgUrl, meta] of collectedImages) {
      const key = meta.quelle_seite ?? "";
      if (!proSeite.has(key)) proSeite.set(key, []);
      proSeite.get(key).push([imgUrl, meta]);
    }
    const imageEntries = [...proSeite.entries()]
      .sort((a, b) => (rangDerSeite.get(a[0]) ?? 4) - (rangDerSeite.get(b[0]) ?? 4))
      .flatMap(([, eintraege]) =>
        eintraege
          .sort((a, b) => flaeche(b[1]) - flaeche(a[1]))
          .slice(0, MAX_IMAGES_PER_PAGE)
      )
      .slice(0, MAX_IMAGES_DOWNLOAD);

    for (let i = 0; i < imageEntries.length; i++) {
      const [imgUrl, meta] = imageEntries[i];
      const geladen = await downloadBild(context, imgUrl, bilderDir, `bild-${String(i + 1).padStart(2, "0")}`, meta);
      const f = geladen?.file;
      if (f) {
        // Maße aus der Datei schlagen die DOM-Werte — dieselbe Begründung wie
        // bei den Logos: die srcset-Breite ist eine Deklaration, die Datei ist
        // die Wahrheit. Ohne das Nachmessen wandert eine hochgerechnete Höhe
        // in den Proportionsfilter von lib/layout.js.
        const ausDatei = masseAusDatei(f);
        assets.bilder.push({
          pfad: path.relative(outDir, f),
          // Die tatsächlich geladene URL, nicht die im DOM gefundene — sonst
          // zeigt der Beleg auf eine Variante, die wir gar nicht gespeichert haben.
          quelle_url: geladen.quelle_url,
          quelle_seite: meta.quelle_seite,
          alt_text: meta.alt,
          breite: ausDatei.breite ?? meta.breite,
          hoehe: ausDatei.hoehe ?? meta.hoehe,
        });
      }
    }
    assets.screenshots = fs.readdirSync(screenshotDir).map((f) => path.join("assets", "screenshots", f));
    console.log(`  Assets: ${assets.logo.length} Logo(s), ${assets.bilder.length} Bild(er) von ${pages.length} Seiten`);

    // ── node-vibrant als Farb-Cross-Check über den Homepage-Screenshot ──
    // Social-Profile deterministisch aus den eingesammelten Links ableiten.
    const { social, fundstellen } = collectSocialProfiles(socialHrefs);
    rawSignals.social_profile = social;
    rawSignals.social_fundstellen = fundstellen;
    const gefunden = Object.entries(social).filter(([, url]) => url).map(([key]) => key);
    console.log(
      gefunden.length
        ? `  Social-Profile verlinkt: ${gefunden.join(", ")}`
        : "  Social-Profile: keine von der Website aus verlinkt"
    );

    rawSignals.vibrant_palette = await vibrantPalette(shotTop);
    rawSignals.asset_urls = {
      logoCandidates: logoUrls,
      // Header-SVGs aus dem Startseiten-Link (Sprite-Verweis oder Seiten-URL).
      svgLogos: [...collectedSvgLogos.values()].map((m) => m.quelle_url),
      favicon,
      bilder_gesamt: collectedImages.size,
    };

    // ── Ergebnisse schreiben ──
    fs.writeFileSync(path.join(outDir, "raw-signals.json"), JSON.stringify(rawSignals, null, 2));
    fs.writeFileSync(
      path.join(outDir, "pages.json"),
      JSON.stringify(
        {
          quelle_url: url.href,
          gecrawlt_am: new Date().toISOString(),
          abdeckung: [...covered],
          // "llm" oder "regex_fallback" — der Fallback ist ausdrücklich nicht
          // still, er wird hier festgehalten und im QA-Report gemeldet.
          auswahl_methode: auswahlMethode,
          // Wandern in generate.js in qa-report.warnings und degradieren dort
          // den Status. Ein console.warn im Crawl reicht nicht: es erscheint
          // Minuten vor dem Ergebnis und geht im Scrollback unter.
          datenluecken,
          seiten: pages,
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(outDir, "assets.json"),
      JSON.stringify({ ...assets, llm_screenshots: llmShots.map((f) => path.relative(outDir, f)) }, null, 2)
    );

    console.log(`✔ Crawl abgeschlossen: ${outDir}`);
    return outDir;
  } finally {
    await browser.close();
  }
}

// CLI-Einstieg
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const startUrl = process.argv[2];
  if (!startUrl) {
    console.error("Nutzung: node crawl.js <https://firma.de>");
    process.exit(1);
  }
  crawl(startUrl).catch((err) => {
    console.error("Crawl fehlgeschlagen:", err);
    process.exit(1);
  });
}
