/**
 * lib/logo-tone.js — misst, ob ein Logo auf weißem Grund unsichtbar wäre.
 *
 * Hintergrund: Logos, die für dunkle Website-Header gezeichnet sind (weiße
 * Wortmarke, transparenter Grund), verschwinden auf Briefbogen, Flyer und
 * Visitenkarte. Sie müssen dort als dunkle Silhouette gedruckt werden.
 *
 * Die frühere Heuristik zählte Farbangaben im SVG-Quelltext. Sie lag beim
 * EG-Plastic-Logo falsch: blaue Fläche (#1771B8) mit weißer Aussparungsschrift
 * (#FFFFFF) — eine von zwei Farben hell, also 50%, also invertiert. Ergebnis:
 * ein schwarzer Klotz auf jedem Druckstück. Farben zu zählen sagt nichts über
 * Flächen, und eingebettete Raster oder Verläufe sieht eine Regex ohnehin nie.
 *
 * Deshalb wird das Logo jetzt tatsächlich gerastert und Pixel für Pixel
 * ausgewertet.
 */

/** Ab dieser relativen Luminanz gilt ein Pixel als "hell". */
const HELL_AB = 0.85;
/** Erst ab diesem Anteil heller Pixel ist das Logo auf Weiß unbrauchbar. */
const SCHWELLE = 0.9;
/** Ab diesem Anteil deckender Pixel bringt das Logo eigene Fläche mit. */
const DECKUNG_AB = 0.5;

/**
 * @param {import("playwright").Page} page  geteilte Playwright-Page
 * @param {string|null} logoDataUri         Logo als data-URI (lib/io.js: dataUri)
 * @returns {Promise<{dunkeln: boolean, eigeneFlaeche: boolean, hellAnteil: number|null, deckung: number|null, grund: string}>}
 */
export async function analyseLogoTon(page, logoDataUri) {
  if (!logoDataUri) {
    return { dunkeln: false, eigeneFlaeche: false, hellAnteil: null, deckung: null, grund: "kein Logo" };
  }

  const ergebnis = await page.evaluate(
    async ({ src, hellAb }) => {
      const img = new Image();
      const geladen = await new Promise((fertig) => {
        img.onload = () => fertig(true);
        img.onerror = () => fertig(false);
        img.src = src;
      });
      if (!geladen) return null;

      // Feste Rasterbreite: SVGs ohne intrinsische Größe rendern sonst 0×0.
      const breite = 256;
      const seite = (img.naturalHeight || 1) / (img.naturalWidth || 1);
      const hoehe = Math.max(1, Math.min(512, Math.round(breite * seite)));

      const canvas = document.createElement("canvas");
      canvas.width = breite;
      canvas.height = hoehe;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, breite, hoehe);

      let sichtbar = 0;
      let hell = 0;
      let deckend = 0;
      try {
        const { data } = ctx.getImageData(0, 0, breite, hoehe);
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > 250) deckend++; // trägt eigene Fläche statt Transparenz
          if (data[i + 3] < 32) continue; // transparent zählt nicht mit
          sichtbar++;
          const lum = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
          if (lum > hellAb) hell++;
        }
      } catch {
        return null; // getImageData blockiert (sollte bei data-URIs nicht passieren)
      }
      return { sichtbar, hell, deckend, gesamt: breite * hoehe };
    },
    { src: logoDataUri, hellAb: HELL_AB }
  );

  if (!ergebnis || ergebnis.sichtbar < 50) {
    // Nicht messbar → nicht anfassen. Ein unverändertes Logo ist im Zweifel
    // besser als ein fälschlich geschwärztes. `eigeneFlaeche` fällt dabei auf
    // true: die Platte zeigt das Logo immer, der Filter kann es zerstören.
    return { dunkeln: false, eigeneFlaeche: true, hellAnteil: null, deckung: null, grund: "nicht messbar" };
  }

  const hellAnteil = ergebnis.hell / ergebnis.sichtbar;
  const deckung = ergebnis.deckend / ergebnis.gesamt;
  return {
    dunkeln: hellAnteil >= SCHWELLE,
    // Trennt Silhouetten-Grafik (transparenter Grund) von Logos, die ihren
    // eigenen Hintergrund mitbringen. Gemessen an echten Marken: Wickert 15 %,
    // mt-annaberg 19–43 % (Silhouetten) gegen EG-Plastic 53 %, RAFI 69 %,
    // PLAST-CONTROL 100 % (eigene Fläche). Die Lücke liegt bei 50 %.
    eigeneFlaeche: deckung >= DECKUNG_AB,
    hellAnteil: Number(hellAnteil.toFixed(3)),
    deckung: Number(deckung.toFixed(3)),
    grund:
      `${Math.round(hellAnteil * 100)} % der sichtbaren Pixel sind hell, ` +
      `${Math.round(deckung * 100)} % der Fläche ist deckend`,
  };
}
