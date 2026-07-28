/**
 * lib/openrouter-image.js — dünner Client für die OpenRouter Image API.
 *
 * Erzeugt Beitragsbilder aus einem Textprompt plus optionalen Referenzbildern
 * (Kundenlogo/-fotos als data-URIs). Endpoint: POST /api/v1/images.
 *
 * Bewusst ohne SDK — globales fetch (Node ≥20) reicht. Fehler (kein Key,
 * HTTP-Fehler, leere Antwort) werfen sauber; der Aufrufer (render.js)
 * entscheidet über den HTML-Fallback. KEIN stiller Fallback hier.
 */

const ENDPOINT = "https://openrouter.ai/api/v1/images";

export const DEFAULT_IMAGE_MODEL = process.env.OPENROUTER_IMAGE_MODEL || "google/gemini-2.5-flash-image";

/** True, wenn ein OpenRouter-Key gesetzt ist (KI-Pfad grundsätzlich möglich). */
export function hasOpenRouterKey() {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

/**
 * Generiert ein Bild und gibt es als Buffer zurück.
 *
 * @param {object} opts
 * @param {string} opts.prompt            — vollständiger Bildprompt (Brand + Vorlage).
 * @param {string[]} [opts.referenceImages] — data-URIs (data:image/...;base64,...) als Vorlagen.
 * @param {string} [opts.model]           — OpenRouter-Modell-ID.
 * @param {string} [opts.aspectRatio]     — z.B. "1:1".
 * @param {number} [opts.timeoutMs]       — Abbruch nach n ms.
 * @returns {Promise<{buffer: Buffer, mediaType: string}>}
 */
export async function generateImage({
  prompt,
  referenceImages = [],
  model = DEFAULT_IMAGE_MODEL,
  aspectRatio = "1:1",
  timeoutMs = 120_000,
}) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY nicht gesetzt.");

  const body = {
    model,
    prompt,
    n: 1,
    aspect_ratio: aspectRatio,
    output_format: "png",
    quality: "high",
  };
  if (referenceImages.length) {
    body.input_references = referenceImages.map((url) => ({ type: "image_url", image_url: { url } }));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        // Optionale Attribution (von OpenRouter empfohlen, unschädlich wenn ignoriert).
        "HTTP-Referer": "https://immersive-markets.de",
        "X-Title": "Leadmagnet Social Creatives",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    throw new Error(`OpenRouter-Anfrage fehlgeschlagen: ${error.message}`);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`OpenRouter HTTP ${response.status}: ${detail.slice(0, 300)}`);
  }

  const json = await response.json();
  const item = json?.data?.[0];
  const b64 = item?.b64_json;
  if (!b64) {
    throw new Error(`OpenRouter-Antwort ohne Bilddaten (model ${model}).`);
  }
  return { buffer: Buffer.from(b64, "base64"), mediaType: item.media_type || "image/png" };
}
