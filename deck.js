/**
 * deck.js — Erzeugt das Pitch-Deck pro Kunde:
 *   rendered/deck/marketingkonzept-<slug>.html  (interaktiv, deck-stage-Runtime)
 *   rendered/deck/marketingkonzept-<slug>.pdf   (Print-Variante, 1920×1080/Seite)
 *
 * Die PDF entsteht aus einer runtime-freien Print-Variante derselben
 * Slide-Builder — bewusst NICHT aus der .dc.html (deren Runtime lädt
 * React/Babel von unpkg; Bootstrap-Timing wäre im Headless-Print brittle).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { writeText, emptyDir, ensureDir } from "./lib/io.js";
import { buildDeckSections, deckHelmet } from "./deck-slides.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_DIR = path.join(here, "deck-runtime");
const PLATFORM_LOGO_DIR = path.join(here, "assets", "platform-logos");

/** Die drei Kanal-Logos als SVG-data-URIs — einmal geladen, in beiden Deck-Varianten inline. */
function loadPlatformLogos() {
  const logos = {};
  for (const platform of ["linkedin", "instagram", "facebook"]) {
    const file = path.join(PLATFORM_LOGO_DIR, `${platform}.svg`);
    if (fs.existsSync(file)) {
      const svg = fs.readFileSync(file, "utf8");
      logos[platform] = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    }
  }
  return logos;
}

export function buildDeckHtml(ctx) {
  const sections = buildDeckSections(ctx);
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script src="./support.js"></script>
</head>
<body>
<x-dc>
${deckHelmet(ctx.theme.fontLinks)}
<x-import component-from-global-scope="deck-stage" from="./deck-stage.js" width="1920" height="1080" hint-size="100%,100%">

${sections.join("\n\n")}

</x-import>
</x-dc>
</body>
</html>
`;
}

export function buildDeckPrintHtml(ctx) {
  const sections = buildDeckSections(ctx);
  // deckHelmet liefert <helmet>…</helmet> — für die Print-Variante den
  // Inhalt direkt in den <head> übernehmen.
  const headContent = deckHelmet(ctx.theme.fontLinks).replace(/^<helmet>/, "").replace(/<\/helmet>$/, "");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
${headContent}
<style>
@page{size:1920px 1080px;margin:0}
html,body{margin:0;background:#fff;height:auto}
section{width:1920px;height:1080px;page-break-after:always;break-inside:avoid;overflow:hidden}
</style>
</head>
<body>
${sections.join("\n\n")}
</body>
</html>
`;
}

/** Eine einzelne Folie (1920×1080) als eigenständiges, runtime-freies Dokument. */
function buildSingleSectionHtml(ctx, section) {
  const headContent = deckHelmet(ctx.theme.fontLinks).replace(/^<helmet>/, "").replace(/<\/helmet>$/, "");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
${headContent}
<style>
@page{size:1920px 1080px;margin:0}
html,body{margin:0;background:#fff}
section{width:1920px;height:1080px;overflow:hidden}
</style>
</head>
<body>
${section}
</body>
</html>
`;
}

/**
 * Rendert Deck (HTML + PDF) nach rendered/deck/. `page` ist die geteilte
 * Playwright-Page aus renderPackage. baseCtx enthält pkg/profile/input/theme/
 * imBrand/logo — die Bildauflösung (relative Pfade vs. dataUri) wird hier
 * je Ausgabeziel gesetzt.
 */
export async function renderDeck(outDir, page, baseCtx) {
  const slug = path.basename(outDir);
  const deckDir = emptyDir(path.join(outDir, "rendered", "deck"));
  const assetDir = ensureDir(path.join(deckDir, "assets", "social"));

  // Runtime + Social-PNGs in den Deck-Ordner (Liefereinheit = der Ordner).
  for (const file of ["deck-stage.js", "support.js"]) {
    fs.copyFileSync(path.join(RUNTIME_DIR, file), path.join(deckDir, file));
  }
  const socialSrcDir = path.join(outDir, "rendered", "social");
  for (const file of fs.readdirSync(socialSrcDir)) {
    fs.copyFileSync(path.join(socialSrcDir, file), path.join(assetDir, file));
  }

  const auditMeta = baseCtx.auditMeta ?? null;
  const imQr = await QRCode.toDataURL(`https://${baseCtx.imBrand.brand.website}`, { margin: 1, width: 300, errorCorrectionLevel: "M" });

  const pngDataUri = (post) => {
    const file = path.join(socialSrcDir, `${post.id}.png`);
    return fs.existsSync(file) ? `data:image/png;base64,${fs.readFileSync(file).toString("base64")}` : "";
  };

  const platformLogos = loadPlatformLogos();
  const ctxRelative = { ...baseCtx, auditMeta, imQr, platformLogos, images: { socialSrc: (post) => `assets/social/${post.id}.png` } };
  const ctxInline = { ...baseCtx, auditMeta, imQr, platformLogos, images: { socialSrc: pngDataUri } };

  const htmlFile = path.join(deckDir, `marketingkonzept-${slug}.html`);
  writeText(htmlFile, buildDeckHtml(ctxRelative));

  const pdfFile = path.join(deckDir, `marketingkonzept-${slug}.pdf`);
  await page.setContent(buildDeckPrintHtml(ctxInline), { waitUntil: "load" });
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.pdf({ path: pdfFile, width: "1920px", height: "1080px", printBackground: true });

  // Screenshot der „Inhalt"-Folie (Folie 2) — dient auf der Landingpage als
  // klickbare Deck-Vorschau (verlinkt aufs PDF) statt eines iframe-Embeds.
  const sections = buildDeckSections(ctxInline);
  const tocIndex = sections.findIndex((s) => /data-label="Inhalt"/.test(s));
  const tocSection = sections[tocIndex >= 0 ? tocIndex : 1];
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.setContent(buildSingleSectionHtml(ctxInline, tocSection), { waitUntil: "load" });
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  const tocPngFile = path.join(deckDir, "inhalt-preview.png");
  await page.screenshot({ path: tocPngFile, type: "png", clip: { x: 0, y: 0, width: 1920, height: 1080 } });

  const slideCount = (buildDeckHtml(ctxRelative).match(/<section /g) || []).length;
  return {
    html: `deck/marketingkonzept-${slug}.html`,
    pdf: `deck/marketingkonzept-${slug}.pdf`,
    tocPreview: "deck/inhalt-preview.png",
    slides: slideCount,
  };
}
