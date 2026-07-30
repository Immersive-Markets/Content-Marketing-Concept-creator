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

const MAX_EXTRA_PAGES = 6; // zusätzlich zur Homepage
const MAX_IMAGES_DOWNLOAD = 24;
const VIEWPORT = { width: 1440, height: 900 };
const NAV_TIMEOUT = 30_000;

// Seitenauswahl: eine Seite pro Kategorie (beste Übereinstimmung gewinnt),
// Leistungen/Produkte dürfen bis zu 2 Seiten stellen.
const PAGE_CATEGORIES = [
  { name: "ueber_uns", re: /ueber|über|about|unternehmen|firma|team|wir-/i, max: 1 },
  { name: "leistungen", re: /leistung|produkt|service|angebot|loesung|lösung|portfolio|sortiment/i, max: 2 },
  { name: "kontakt", re: /kontakt|contact/i, max: 1 },
  { name: "impressum", re: /impressum|imprint/i, max: 1 },
  { name: "referenzen", re: /referenz|projekt|case/i, max: 1 },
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

    const images = [];
    const seenImages = new Set();
    document.querySelectorAll("img").forEach((img) => {
      const u = abs(img.currentSrc || img.src);
      if (!u || seenImages.has(u)) return;
      if (
        img.naturalWidth > 200 &&
        img.naturalHeight > 200 &&
        !/\/(icons?|flags?)\/|pixel|tracking|captcha|\.svg\?rev/i.test(u)
      ) {
        seenImages.add(u);
        images.push({
          url: u,
          alt: img.alt?.trim() || null,
          breite: img.naturalWidth,
          hoehe: img.naturalHeight,
        });
      }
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
const SITEMAP_CONTENT_HINT = /(page|site|content|cms|custom|main|index)/i;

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
      ...locs.filter((l) => SITEMAP_CONTENT_HINT.test(l)),
      ...locs.filter((l) => !SITEMAP_CONTENT_HINT.test(l)),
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

/** Homepage + max. 6 weitere Seiten nach Kategorie-Keywords auswählen. */
function selectPages(homepageUrl, candidateUrls) {
  const selected = [homepageUrl];
  const seen = new Set([new URL(homepageUrl).pathname]);

  for (const cat of PAGE_CATEGORIES) {
    let taken = 0;
    for (const url of candidateUrls) {
      if (taken >= cat.max || selected.length >= 1 + MAX_EXTRA_PAGES) break;
      const u = new URL(url);
      if (seen.has(u.pathname)) continue;
      // Kurze Pfade bevorzugen (Hauptseiten statt tiefer Detailseiten)
      if (cat.re.test(u.pathname) && u.pathname.split("/").filter(Boolean).length <= 3) {
        selected.push(url);
        seen.add(u.pathname);
        taken++;
      }
    }
  }
  return selected;
}

/** Welche PAGE_CATEGORIES deckt eine Auswahl ab? (ohne Homepage) */
function coveredCategories(urls) {
  const covered = new Set();
  for (const url of urls.slice(1)) {
    const { pathname } = new URL(url);
    for (const cat of PAGE_CATEGORIES) {
      if (cat.re.test(pathname)) covered.add(cat.name);
    }
  }
  return covered;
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
    let pageUrls = selectPages(url.href, candidates);

    // Pflichtseiten, die weder Navigation noch Sitemap hergeben, direkt probieren.
    const missing = ["impressum", "kontakt", "ueber_uns"].filter(
      (c) => !coveredCategories(pageUrls).has(c)
    );
    if (missing.length) {
      const probed = await probeWellKnownPages(context, url.origin, missing);
      if (probed.length) {
        console.log(`  Direkt-Probe fand: ${probed.join(", ")}`);
        candidates = [...new Set([...probed, ...candidates])];
        pageUrls = selectPages(url.href, candidates);
      }
    }

    const covered = coveredCategories(pageUrls);
    console.log(`  Seitenauswahl (${pageUrls.length}):\n    ${pageUrls.join("\n    ")}`);
    for (const cat of ["impressum", "kontakt", "ueber_uns"]) {
      if (!covered.has(cat)) console.warn(`  ⚠ Keine ${cat}-Seite gefunden — Firmendaten werden dünn.`);
    }

    // ── Alle Seiten crawlen: HTML, Fullpage-Screenshot, Text, Assets ──
    const pages = [];
    const socialHrefs = [];
    let subpageShotTaken = false;
    for (let i = 0; i < pageUrls.length; i++) {
      const pageUrl = pageUrls[i];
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
        pages.push({ url: pageUrl, html_file: path.relative(outDir, htmlFile), text });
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

    // Größte Bilder zuerst (og:image ohne Maße wird vorne einsortiert)
    const imageEntries = [...collectedImages.entries()].sort((a, b) => {
      const area = (m) => (m.breite && m.hoehe ? m.breite * m.hoehe : 1200 * 630);
      return area(b[1]) - area(a[1]);
    }).slice(0, MAX_IMAGES_DOWNLOAD);

    for (let i = 0; i < imageEntries.length; i++) {
      const [imgUrl, meta] = imageEntries[i];
      const f = await downloadAsset(context, imgUrl, bilderDir, `bild-${String(i + 1).padStart(2, "0")}`);
      if (f) {
        assets.bilder.push({
          pfad: path.relative(outDir, f),
          quelle_url: imgUrl,
          quelle_seite: meta.quelle_seite,
          alt_text: meta.alt,
          breite: meta.breite,
          hoehe: meta.hoehe,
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
