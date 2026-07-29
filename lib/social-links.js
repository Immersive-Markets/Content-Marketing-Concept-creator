/**
 * lib/social-links.js — Social-Media-Profile deterministisch aus den Links der
 * Website erkennen.
 *
 * Warum nicht per LLM: Die Extraktion sieht nur den bereinigten Fließtext.
 * Footer-Icons sind <a href> ohne Textinhalt — das Modell KANN sie nicht sehen.
 * Beim EG-Plastic-Lauf stand deshalb "Auf keiner Plattform sind
 * Unternehmensprofile auffindbar" im Konzept, während LinkedIn und Facebook
 * im Footer verlinkt waren. Eine falsche Aussage in einem Kundendokument.
 *
 * Gefiltert wird streng: Share-Buttons, Social-Plugins und blanke
 * Plattform-Startseiten sind KEINE Profile. Lieber nichts finden als das
 * falsche Profil behaupten.
 */

/**
 * Erkennungsregeln je Plattform.
 *   host    — Hostname (ohne Sprach-/Mobil-Präfix) muss passen
 *   pfad    — Pfad muss passen, sonst ist es kein Profil
 *   basis   — kanonischer Host für die normalisierte URL
 */
const PLATTFORMEN = {
  linkedin: {
    host: /(^|\.)linkedin\.com$/i,
    pfad: /^\/(company|in|showcase|school)\/[^/]+/i,
    basis: "www.linkedin.com",
  },
  instagram: {
    host: /(^|\.)instagram\.com$/i,
    pfad: /^\/(?!p\/|reel\/|explore\/|accounts\/|share\/)[^/]+/i,
    basis: "www.instagram.com",
  },
  facebook: {
    host: /(^|\.)facebook\.com$/i,
    pfad: /^\/(?!sharer|share|dialog|plugins|tr\b)[^/]+/i,
    basis: "www.facebook.com",
  },
  youtube: {
    host: /(^|\.)(youtube\.com|youtu\.be)$/i,
    pfad: /^\/(channel\/|user\/|c\/|@)[^/]+/i,
    basis: "www.youtube.com",
  },
  xing: {
    host: /(^|\.)xing\.com$/i,
    pfad: /^\/(pages|profile|companies|xbp)\/[^/]+/i,
    basis: "www.xing.com",
  },
  tiktok: {
    host: /(^|\.)tiktok\.com$/i,
    pfad: /^\/@[^/]+/i,
    basis: "www.tiktok.com",
  },
};

export const SOCIAL_KEYS = Object.keys(PLATTFORMEN);

/** Grober Vorfilter für den Browser-Kontext — hält die Datenmenge klein. */
export const SOCIAL_HINT = /linkedin|instagram|facebook|youtube|youtu\.be|xing|tiktok/i;

/** Sharer-/Tracking-Muster, die nie ein Profil sind. */
const KEIN_PROFIL = /\/(sharer|share|shareArticle|sharing|intent|dialog|plugins|widgets|embed|login|signup|watch)\b/i;

/**
 * Ordnet eine URL einer Plattform zu und normalisiert sie.
 * @returns {{platform: string, url: string}|null}
 */
export function classifySocialUrl(href) {
  let url;
  try {
    url = new URL(String(href));
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (KEIN_PROFIL.test(url.pathname) || url.searchParams.has("u")) return null;

  const pfad = url.pathname.replace(/\/+$/, "") || "/";

  for (const [platform, regeln] of Object.entries(PLATTFORMEN)) {
    if (!regeln.host.test(url.hostname)) continue;
    if (!regeln.pfad.test(pfad)) return null; // richtige Plattform, aber kein Profil
    // Query und Fragment fliegen raus (?ref=page_internal, #_=_ u.ä.),
    // Host wird kanonisch (de.linkedin.com / m.facebook.com → www.…).
    return { platform, url: `https://${regeln.basis}${pfad}` };
  }
  return null;
}

/**
 * Baut aus allen gefundenen Links das social-Objekt für das CI-Profil.
 *
 * @param {Array<{href: string, seite: string}>} treffer
 * @returns {{social: Record<string,string|null>, fundstellen: Array}}
 */
export function collectSocialProfiles(treffer) {
  const social = Object.fromEntries(SOCIAL_KEYS.map((key) => [key, null]));
  const fundstellen = [];
  const gesehen = new Set();

  for (const { href, seite } of treffer || []) {
    const hit = classifySocialUrl(href);
    if (!hit) continue;
    const schluessel = `${hit.platform}|${hit.url}`;
    if (gesehen.has(schluessel)) continue;
    gesehen.add(schluessel);
    fundstellen.push({ platform: hit.platform, url: hit.url, gefunden_auf: seite });
    // Erster Treffer je Plattform gewinnt — die Seiten werden in der
    // Crawl-Reihenfolge übergeben (Homepage zuerst).
    if (!social[hit.platform]) social[hit.platform] = hit.url;
  }

  return { social, fundstellen };
}
