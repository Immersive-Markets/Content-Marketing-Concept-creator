/** lib/text.js — Text-Helfer für die Pipeline. */

/** Anzeigenamen der drei Social-Kanäle — einzige Quelle der Wahrheit. */
export const PLATFORM_LABEL = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook" };

export function cleanWhitespace(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function slugify(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => ({ ä: "ae", ö: "oe", ü: "ue", ß: "ss" }[c]))
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** "Mustermann GmbH & Co. KG" → "Mustermann" (für Fließtext). */
export function stripLegalSuffix(name) {
  return String(name ?? "")
    .replace(/[,]?\s*\b(gmbh\s*&\s*co\.?\s*kg|gmbh|aktiengesellschaft|ag|kgaa|kg|ohg|ug\s*\(haftungsbeschränkt\)|ug|se|e\.\s*k\.|gbr|inc\.?|ltd\.?)\s*$/i, "")
    .trim();
}

export function firstSentence(text, maxLength = 200) {
  const clean = cleanWhitespace(text);
  if (!clean) return "";
  const match = clean.match(/^.*?[.!?](\s|$)/);
  const sentence = match ? match[0].trim() : clean;
  return sentence.length > maxLength ? `${sentence.slice(0, maxLength - 1).trimEnd()}…` : sentence;
}

export function includesAny(text, keywords) {
  const haystack = String(text ?? "").toLowerCase();
  return keywords.some((keyword) => haystack.includes(keyword));
}
