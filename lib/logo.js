/**
 * lib/logo.js — Auswahl des richtigen Firmenlogos aus dem Download-Bestand.
 *
 * Die DOM-Heuristik in crawl.js sammelt alles ein, was nach Logo aussieht:
 * Header-Icons, Login-Symbole, Pfeile, Partnerlogos — und irgendwo dazwischen
 * die eigentliche Wortmarke. Bis hierher war die Auswahl `assets.logo[0]`, also
 * das erste Fundstück in DOM-Reihenfolge. Bei BROSA war das ein 24x24-Login-Icon,
 * während die Wortmarke (195x34) als sechster Eintrag danebenlag.
 *
 * Die Information, welches Asset das echte Logo ist, liegt längst vor: der
 * Visual-Identity-Call schreibt sie nach `visual_identity.logo.primaer_url`.
 * Was fehlte, war das Mapping URL→Datei — das liefert jetzt `quelle_url` aus
 * crawl.js. Diese Datei bringt beides zusammen.
 *
 * Kein stiller Fallback: jede Auswahl trägt ihren Grund (`grund`), und der
 * QA-Check in generate.js schlägt an, wenn nur die letzte Stufe entschieden hat.
 */

import fs from "node:fs";
import path from "node:path";
import { asArray, dataUri } from "./io.js";
import { analyseLogoTon } from "./logo-tone.js";

/** Reihenfolge = Verlässlichkeit. `fallback_erstes` ist das alte Verhalten. */
export const LOGO_GRUENDE = [
  "primaer_url",          // exakter Treffer auf die vom LLM erkannte Haupt-URL
  "variante",             // Treffer auf eine der erkannten Logo-Varianten
  "heuristik_wortmarke",  // breitestes Asset mit Wortmarken-Proportion
  "fallback_erstes",      // keine Information — erstes Asset (Altverhalten)
];

/** Auswahlgründe, die als belastbar gelten (QA-Gate). */
export const LOGO_GRUENDE_BELASTBAR = new Set(["primaer_url", "variante", "heuristik_wortmarke"]);

/**
 * URLs vergleichbar machen: Protokoll, führendes www., Query, Fragment und
 * abschließender Slash fallen weg. TYPO3 & Co. liefern dieselbe Datei mal mit,
 * mal ohne Cache-Buster.
 */
function normalizeUrl(url) {
  if (!url || typeof url !== "string") return null;
  try {
    const u = new URL(url);
    const pfad = decodeURIComponent(u.pathname).replace(/\/+$/, "");
    return `${u.hostname.replace(/^www\./, "")}${pfad}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase() || null;
  }
}

/** Logo-Einträge (Objekte oder Alt-Strings) auf eine einheitliche Form bringen. */
function kandidaten(profile, outDir) {
  return asArray(profile?.assets?.logo)
    .map((l) => (typeof l === "string" ? { pfad: l, rolle: "logo" } : l))
    .filter((l) => l?.pfad)
    .filter((l) => l.rolle !== "favicon")
    // Ein Favicon-Pfad aus einem Altprofil trägt keine rolle — am Namen erkennen.
    .filter((l) => !/(^|\/)favicon\b/i.test(l.pfad))
    .filter((l) => {
      const file = path.resolve(outDir, l.pfad);
      return fs.existsSync(file) && fs.statSync(file).isFile();
    });
}

const flaeche = (l) => (Number(l.breite) || 0) * (Number(l.hoehe) || 0);
const seitenverhaeltnis = (l) =>
  Number(l.breite) > 0 && Number(l.hoehe) > 0 ? Number(l.breite) / Number(l.hoehe) : null;

/**
 * Wählt das Firmenlogo. Gibt `{ pfad, grund, kandidat }` zurück oder null,
 * wenn gar kein Logo-Asset vorliegt (dann rendern die Layouts die Wortmarke
 * als Text — siehe logoMarkup()/logoMark()).
 */
export function resolveLogo(profile, outDir) {
  const liste = kandidaten(profile, outDir);
  if (!liste.length) return null;

  const vi = profile?.visual_identity?.logo ?? {};

  // a) Exakter bzw. normalisierter Treffer auf die erkannte Haupt-URL.
  const primaer = normalizeUrl(vi.primaer_url);
  if (primaer) {
    const treffer =
      liste.find((l) => l.quelle_url === vi.primaer_url) ??
      liste.find((l) => normalizeUrl(l.quelle_url) === primaer);
    if (treffer) return { pfad: treffer.pfad, grund: "primaer_url", kandidat: treffer };
  }

  // b) Eine der erkannten Varianten (z.B. die Raster-Fassung derselben Marke).
  const varianten = new Set(asArray(vi.varianten).map(normalizeUrl).filter(Boolean));
  if (varianten.size) {
    const treffer = liste.find((l) => varianten.has(normalizeUrl(l.quelle_url)));
    if (treffer) return { pfad: treffer.pfad, grund: "variante", kandidat: treffer };
  }

  // c) Heuristik: Wortmarken sind breit (Schriftzug), Icons quadratisch.
  //    Unter den breiten Kandidaten gewinnt der flächengrößte.
  const breit = liste
    .filter((l) => (seitenverhaeltnis(l) ?? 0) >= 1.8)
    .sort((a, b) => flaeche(b) - flaeche(a));
  if (breit.length) return { pfad: breit[0].pfad, grund: "heuristik_wortmarke", kandidat: breit[0] };

  // d) Keine Information — altes Verhalten, aber jetzt sichtbar begründet.
  return { pfad: liste[0].pfad, grund: "fallback_erstes", kandidat: liste[0] };
}

/**
 * Pixelmessung eines Logos (lib/logo-tone.js): Helligkeitslage und ob es seinen
 * eigenen Hintergrund mitbringt.
 *
 * Geraten wird hier nichts mehr. Die frühere Farbzählung im SVG-Quelltext hat
 * das EG-Plastic-Logo (blaue Fläche mit weißer Aussparungsschrift — eine von
 * zwei Farben hell) für „hell“ erklärt und auf jedem Druckstück zu einem
 * schwarzen Klotz gemacht.
 *
 * `cache`: dieselbe Datei wird pro Lauf mehrfach abgefragt (gewähltes Logo und
 * Gegenstück-Suche) — rastern muss man sie deshalb nur einmal.
 */
async function logoTon(page, outDir, relativePath, cache) {
  if (!cache.has(relativePath)) {
    cache.set(relativePath, await analyseLogoTon(page, dataUri(outDir, relativePath)));
  }
  return cache.get(relativePath);
}

/**
 * Hell- und Dunkel-Fassung des Logos.
 *
 * Viele Websites liefern beide Fassungen als eigene Dateien (`logo.svg` neben
 * `logo-weiss.svg`). Existiert eine zweite Datei mit invertierter Helligkeit,
 * wird sie für die jeweils andere Fläche genommen — das ist immer besser als
 * ein CSS-Filter, der aus einem mehrfarbigen Logo eine Silhouette macht.
 * Sonst bleibt es beim Filter.
 *
 * `logo_hell`   = Fassung für HELLE Flächen (dunkles Logo)
 * `logo_dunkel` = Fassung für DUNKLE Flächen (helles Logo)
 *
 * Braucht eine Playwright-Page, weil beide Eigenschaften gemessen und nicht
 * geraten werden (siehe logoTon()).
 */
export async function resolveLogoVarianten(page, profile, outDir, gewaehlt) {
  const leer = {
    logo_hell: null, logo_hell_filter: "none",
    logo_dunkel: null, logo_dunkel_filter: "none", logo_dunkel_platte: false,
  };
  if (!gewaehlt) return leer;

  const liste = kandidaten(profile, outDir);
  const tonCache = new Map();
  const ton = await logoTon(page, outDir, gewaehlt.pfad, tonCache);
  const gewaehltIstHell = ton.dunkeln;

  // Gegenstück suchen: gleiche Proportion (±15 %), aber andere Helligkeitslage.
  const ar = seitenverhaeltnis(gewaehlt.kandidat ?? {});
  let gegenstueck = null;
  for (const l of liste) {
    if (l.pfad === gewaehlt.pfad) continue;
    const lAr = seitenverhaeltnis(l);
    if (ar && lAr && Math.abs(lAr - ar) / ar > 0.15) continue;
    if ((await logoTon(page, outDir, l.pfad, tonCache)).dunkeln === gewaehltIstHell) continue;
    gegenstueck = l;
    break;
  }

  const hellFassung = gewaehltIstHell ? gegenstueck?.pfad : gewaehlt.pfad;
  const dunkelFassung = gewaehltIstHell ? gewaehlt.pfad : gegenstueck?.pfad;

  return {
    // Helle Fläche: dunkle Fassung nehmen, sonst das gewählte Logo abdunkeln.
    logo_hell: hellFassung ?? gewaehlt.pfad,
    logo_hell_filter: hellFassung ? "none" : "brightness(0)",

    // Dunkle Fläche: helle Fassung nehmen. Fehlt sie, hellt ein Filter das
    // gewählte Logo auf — aber nur, wenn es eine Silhouette auf transparentem
    // Grund ist. Bringt es eigene Fläche mit, macht derselbe Filter aus allem
    // Sichtbaren einen weißen Block: beim PLAST-CONTROL-Logo (deckender
    // schwarzer Balken, gelbe Schrift darauf) blieb genau das übrig. Solche
    // Logos bleiben unverändert und bekommen die weiße Platte.
    //
    // Früher stand hier `istSvg` — das Dateiformat als Stellvertreter für
    // „transparenter Grund“. Der Grund wird jetzt gemessen, damit fällt auch
    // die Fehlbehandlung transparenter Rastergrafiken weg.
    logo_dunkel: dunkelFassung ?? gewaehlt.pfad,
    logo_dunkel_filter: dunkelFassung || ton.eigeneFlaeche ? "none" : "brightness(0) invert(1)",
    logo_dunkel_platte: !dunkelFassung && ton.eigeneFlaeche,
  };
}
