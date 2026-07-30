/**
 * lib/art-direction.js — die gemeinsame Farb- und Rasterschicht aller Creatives.
 *
 * Bis hierher hat render.js die CI-Farben genommen, wie sie kamen, und nur
 * Kontraste nachgerechnet. Das Ergebnis war bei blassen Profilen ein Motiv in
 * hellblau auf hellblau (eg-plastic): technisch kontrastsicher, gestalterisch tot.
 *
 * Die Antwort ist eine Rollenverteilung statt einer Farbliste. Aus der CI kommen
 * nur ZWEI Rollen — der Primärton als Fläche und GENAU EINE Signalfarbe. Die
 * Neutralen (Papier, Stahl, Tinte) stellt das System, weil ein Profilwert dort
 * nichts Gutes beitragen kann: der "hintergrund" einer Website ist meistens
 * schlicht Weiß oder ein Grauton, den niemand als Gestaltungsmittel gewählt hat.
 *
 * Die Marke bleibt trotzdem erkennbar: Fläche und Signal sind die beiden Töne,
 * an denen man eine Firma auf Thumbnail-Größe wiedererkennt.
 *
 * Rein: kein HTML-Dokument, kein Profilzugriff. Rein rechnet diese Datei aus
 * einem `theme` (render.js:themeFromProfile) die Rollen aus; wer daraus zeichnet,
 * entscheiden social-layouts.js und flyer-layouts.js.
 */

// ── Farbmathematik ───────────────────────────────────────────────────────
// Lag bisher in render.js und wird jetzt von Social-Motiven, Flyern und später
// den Druckstücken gebraucht — deshalb hier, nicht dort.

export function rgbOf(hex) {
  const clean = String(hex ?? "").replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

const toHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

/** Relative Luminanz nach WCAG. */
export function relLuminance(hex) {
  const rgb = rgbOf(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [x, y] = [relLuminance(a), relLuminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** Schrift auf einer Fläche: Weiß oder die dunkle Textfarbe — was besser trägt. */
export function inkOn(surface, darkInk) {
  return contrast(surface, "#ffffff") >= contrast(surface, darkInk) ? "#ffffff" : darkInk;
}

/** Hellt einen Ton Richtung Weiß auf (0 = unverändert, 1 = weiß). */
export function tint(hex, amount) {
  const rgb = rgbOf(hex);
  return rgb ? toHex(rgb.map((v) => v + (255 - v) * amount)) : hex;
}

/** Dunkelt einen Ton Richtung Schwarz ab. */
export function shade(hex, amount) {
  const rgb = rgbOf(hex);
  return rgb ? toHex(rgb.map((v) => v * (1 - amount))) : hex;
}

/** Mischt zwei Töne linear (t = 0 → a, t = 1 → b). */
export function mix(a, b, t) {
  const x = rgbOf(a);
  const y = rgbOf(b);
  if (!x || !y) return a;
  return toHex(x.map((v, i) => v + (y[i] - v) * t));
}

/**
 * Buntheit als HSV-Sättigung (0–1): (max − min) / max.
 *
 * Bewusst nicht die HSL-Sättigung — die schießt bei fast weißen Tönen nach oben
 * (#fdeee6 kommt dort auf 0,85, obwohl das ein blasses Creme ist) und würde
 * harmlose Pastellflächen aussperren. Über max normiert liegt derselbe Ton bei
 * 0,09, ein Neongrün dagegen bei 1,0.
 */
export function saturation(hex) {
  const rgb = rgbOf(hex);
  if (!rgb) return 0;
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  return max === 0 ? 0 : (max - min) / max;
}

/**
 * Taugt eine Farbe als 1080x1080-Vollfläche?
 *
 * Nein, wenn sie hochchromatisch UND hell ist — das ist die Signatur der
 * Neon-CTA-Farben (Vetter #bfff00, sipgate #deff00), die als Vollfläche wie ein
 * Fehldruck wirken. Bewusst UND, nicht ODER: ein tiefes Markenrot (#cc0000,
 * Sättigung 1,0 / Luminanz 0,13) oder ein Pastellblau (#8ed1fc, Sättigung 0,95 /
 * Luminanz 0,58) sind vollflächig völlig in Ordnung; eine ODER-Verknüpfung
 * hätte über die Hälfte aller Bestandsprofile ausgesperrt.
 *
 * Zweites Argument ist der Ton, gegen den sich die Fläche abheben muss (früher
 * theme.background, jetzt das Systempapier).
 */
export function taugtAlsFlaeche(hex, gegen = NEUTRAL.paper) {
  if (saturation(hex) > 0.6 && relLuminance(hex) > 0.65) return false;
  // Eine "Fläche", die sich vom Papier nicht abhebt, ist keine eigene Farbwelt,
  // sondern eine Kopie — genau der Effekt, der die Motive gleich aussehen ließ.
  if (contrast(hex, gegen) < 1.5) return false;
  return true;
}

// ── Systemneutrale ───────────────────────────────────────────────────────
// Fest, nicht aus dem Profil. Warmes Papier statt Reinweiß und ein blaustichiger
// Stahl statt Neutralgrau — beides ist der Unterschied zwischen "gestaltet" und
// "Standardeinstellung", und beides verträgt sich mit jeder Markenfarbe.

export const NEUTRAL = {
  paper: "#f4f1e9",
  steel: "#65727b",
  ink: "#101316",
  line: "rgba(16,19,22,.16)",
  lineOnDark: "rgba(255,255,255,.22)",
};

/**
 * Die Fläche muss dunkel genug sein, um Weiß zu tragen. Ein heller Primärton
 * (Pastellmarken, aber auch reines Gelb) wird deshalb Richtung Tinte gezogen,
 * statt ihn als "dunkle" Farbwelt auszugeben, die keine ist.
 */
function flaecheAus(primary) {
  if (!rgbOf(primary)) return NEUTRAL.ink;
  return relLuminance(primary) > 0.32 ? mix(primary, NEUTRAL.ink, 0.62) : primary;
}

/**
 * GENAU eine Signalfarbe — das ist der Kern des Looks. Sie taucht in jedem
 * Colorway an denselben Stellen auf: Pille, Balken, Kennzahl, Ziffernkreis.
 *
 * Bemessen wird sie an der dunklen Markenfläche, weil dort die meisten Motive
 * spielen. Ob sie auch auf Papier trägt, ist NICHT ihr Problem — das löst
 * resolveColorway() pro Fläche. Der Versuch, einen Ton zu finden, der auf hell
 * UND dunkel trägt, hätte bei jeder einfarbigen Blau-Marke (eg-plastic) alle
 * echten CI-Akzente verworfen und ein blasses Derivat zurückgegeben, das nirgends
 * gut aussieht.
 *
 * Reihenfolge: erklärte Akzente des Profils, dann die Sekundärfarbe, dann ein
 * aufgehellter Primärton — nie eine erfundene Fremdfarbe, das wäre keine CI mehr.
 */
function signalAus(theme, flaeche) {
  const traegt = (hex) => Boolean(rgbOf(hex)) && contrast(hex, flaeche) >= 3;

  // Buntere Kandidaten zuerst: ein Signal soll signalisieren.
  const kandidaten = [...(theme.accents ?? []), theme.secondary]
    .filter(Boolean)
    .sort((a, b) => saturation(b) - saturation(a));
  const treffer = kandidaten.find(traegt);
  if (treffer) return treffer;

  for (const amount of [0.45, 0.6, 0.72, 0.82]) {
    const abgeleitet = tint(theme.primary, amount);
    if (traegt(abgeleitet)) return abgeleitet;
  }
  return tint(theme.primary, 0.72);
}

/**
 * Die Farbrollen einer Firma. Einmal je Lauf bauen, an alle Renderer weiterreichen.
 *
 * @param {object} theme  aus render.js:themeFromProfile()
 * @returns {{paper,steel,ink,flaeche,flaecheInk,signal,signalInk,signalFlaechig,line,lineOnDark}}
 */
export function artDirection(theme) {
  const flaeche = flaecheAus(theme.primary);
  const signal = signalAus(theme, flaeche);
  return {
    paper: NEUTRAL.paper,
    steel: NEUTRAL.steel,
    ink: NEUTRAL.ink,
    line: NEUTRAL.line,
    lineOnDark: NEUTRAL.lineOnDark,
    flaeche,
    flaecheInk: inkOn(flaeche, NEUTRAL.ink),
    signal,
    signalInk: inkOn(signal, NEUTRAL.ink),
    // Verträgt das Signal große Flächen (Scheiben, halbe Bildkanten) oder nur
    // schmale Elemente (Balken, Pillen)? Der Flächendeckel gegen Neon-CTA-Töne.
    signalFlaechig: taugtAlsFlaeche(signal),
  };
}

/**
 * Löst einen Colorway zu einer konkreten Fläche auf.
 *
 * Die drei Namen bleiben (hell/dunkel/akzent — sie stehen so im Schema), aber
 * sie bedeuten jetzt Flächenfamilien statt beliebiger Profilfarben:
 *   hell   → Systempapier
 *   dunkel → Markenfläche
 *   akzent → Signal als Fläche, wenn es das verträgt; sonst eine Stahlfassung
 *            der Markenfläche. Der bisherige Weg (Primärton zu 88 % aufhellen)
 *            erzeugte genau die ausgewaschenen Motive, die das hier ablöst.
 */
export function surfaceFor(colorway, ad) {
  if (colorway === "hell") return ad.paper;
  if (colorway === "akzent") {
    return ad.signalFlaechig && contrast(ad.signal, ad.flaeche) >= 2.5
      ? ad.signal
      : mix(ad.flaeche, NEUTRAL.steel, 0.55);
  }
  return ad.flaeche;
}

/**
 * Vollständige Palette eines Colorways — das, was ein Renderer wirklich braucht.
 *
 * Der springende Punkt ist die Signalfarbe AUF dieser Fläche. Global gibt es nur
 * eine, aber sie kann auf einer bestimmten Fläche unbrauchbar sein — im Colorway
 * "akzent" ist das Signal sogar die Fläche selbst (rafi: #4580b3 auf #4580b3,
 * Kontrast 1,0), und auf Papier verschwindet ein helles Signal (eg-plastic:
 * #bed7eb, Kontrast 1,3). Beides sind unsichtbare Pillen und Balken.
 *
 * Die Leiter hält die Marke zusammen, statt in eine Fremdfarbe auszuweichen:
 * erst das Signal selbst, dann die Markenfläche als Gegenfarbe (die klassische
 * Umkehrung), dann derselbe Ton nachgedunkelt/aufgehellt, zuletzt die Tinte.
 */
export function resolveColorway(colorway, ad) {
  const surface = surfaceFor(colorway, ad);
  const ink = inkOn(surface, ad.ink);
  const traegt = (hex) => Boolean(rgbOf(hex)) && contrast(hex, surface) >= 2.5;

  const leiter = [
    ad.signal,
    ad.flaeche,
    ...[0.3, 0.5, 0.7].map((t) => shade(ad.signal, t)),
    ...[0.4, 0.62, 0.8].map((t) => tint(ad.signal, t)),
    ink,
  ];
  const signal = leiter.find(traegt) ?? ink;

  return {
    surface,
    ink,
    signal,
    signalInk: inkOn(signal, ad.ink),
    line: ink === "#ffffff" ? ad.lineOnDark : ad.line,
    // Verträgt der Signalton AUF DIESER Fläche großflächige Elemente (Scheiben,
    // halbe Bildkanten) oder nur schmale (Balken, Pillen)?
    signalFlaechig: taugtAlsFlaeche(signal, surface),
    logoFilter: ink === "#ffffff" ? "brightness(0) invert(1)" : "brightness(0)",
  };
}

/**
 * Logo-Fassung für einen bestimmten Grund.
 *
 * render.js löst Fassung und Filter gegen die FLÄCHE auf. Layouts setzen ihre
 * Marke aber oft woanders hin: auf den Scrim über einem Foto, in ein dunkles
 * Kopfband, auf eine helle Platte. Dort gilt der Grund, nicht die Fläche.
 *
 * Der Sonderfall, der ohne diese Funktion dreimal danebengeht: liegt eine weiße
 * Platte (Rasterlogo mit deckendem Hintergrund, keine helle Gegenfassung), ist
 * der Grund UNTER dem Logo wieder hell — dann die helle Fassung mit hellem
 * Filter, sonst steht ein weiß invertiertes Logo auf weißer Platte und man
 * liefert einen leeren Kasten aus.
 *
 * @param {object} ctx    braucht `logos: {hell, dunkel}` und `theme`
 * @param {"hell"|"dunkel"} grund
 */
export function logoAuf(ctx, grund) {
  const { logos = {}, theme = {} } = ctx;
  const platte = grund === "dunkel" && Boolean(theme.logoDarkPlate);
  const hellerGrund = grund === "hell" || platte;
  return {
    ...ctx,
    ink: grund === "dunkel" ? "#ffffff" : ctx.ink,
    logo: (hellerGrund ? logos.hell : logos.dunkel) ?? logos.hell ?? logos.dunkel ?? ctx.logo,
    logoFilter: hellerGrund ? theme.logoOnLight : theme.logoOnDark,
    logoPlatte: platte,
  };
}

// ── Raster und Typografie ────────────────────────────────────────────────

/**
 * Alle Maße in `cqw` — Prozent der Motivbreite. Damit ist dasselbe Layout im
 * 1080er-Quadrat, im A5-Flyer und in der Deck-Vorschau identisch proportioniert,
 * ohne dass irgendwo eine zweite Zahlenreihe gepflegt werden muss.
 */
export const SCALE = {
  safe: 6.2,
  gap: 2.2,
  kicker: 1.55,
  copy: 2.15,
  headline: 7.4,
  headlineXl: 10,
  big: 16,
  radius: 1.7,
};

/**
 * Gemeinsames Grundvokabular für alle Creatives.
 *
 * Der `container-type:inline-size` auf `.canvas` ist die Voraussetzung dafür,
 * dass `cqw` überhaupt etwas bedeutet — ohne ihn fällt jede Größe auf 0.
 *
 * `ad` ist hier die VERSCHMOLZENE Fassung `{...artDirection(), ...resolveColorway()}`:
 * die Rollen der Firma, überschrieben von dem, was auf dieser Fläche wirklich
 * trägt. Wer nur `artDirection()` hineinreicht, bekommt Pillen, die im Colorway
 * "akzent" mit ihrer eigenen Fläche verschmelzen.
 */
export function baseCss(ad, theme) {
  return `
.canvas{container-type:inline-size;position:relative;overflow:hidden;isolation:isolate}
.canvas *{min-width:0}
.safe{position:absolute;inset:${SCALE.safe}cqw;z-index:4;display:flex;flex-direction:column}

.photo{position:relative;overflow:hidden;background-color:${ad.steel};background-image:var(--photo);background-size:cover;background-position:center}
.photo::after{content:"";position:absolute;inset:0;background:var(--overlay,linear-gradient(180deg,transparent 40%,rgba(7,12,16,.72)));pointer-events:none}
.photo>*{position:relative;z-index:2}

.kicker{font-size:${SCALE.kicker}cqw;font-weight:900;letter-spacing:.14em;text-transform:uppercase}
.headline{font-family:${theme.headingFont};margin:0;font-size:${SCALE.headline}cqw;line-height:.94;letter-spacing:-.045em;font-weight:800;text-wrap:balance}
.copy{margin:0;font-size:${SCALE.copy}cqw;line-height:1.35}
.big{font-family:${theme.headingFont};font-size:${SCALE.big}cqw;line-height:.78;letter-spacing:-.08em;font-weight:900}

.pill{display:inline-flex;align-items:center;gap:.9cqw;width:max-content;max-width:100%;padding:1.15cqw 1.9cqw;border-radius:999px;font-size:${SCALE.kicker}cqw;font-weight:900;line-height:1;background:${ad.signal};color:${ad.signalInk}}
.bar{height:.72cqw;width:6.4cqw;border-radius:.36cqw;background:${ad.signal}}
.edge{position:absolute;inset:0;background:linear-gradient(90deg,${ad.signal} 0 1.25cqw,transparent 1.25cqw);z-index:3;pointer-events:none}

/* Textfit braucht eine begrenzte Box, sonst gibt es nichts zu unterschreiten.
 *
 * clip statt hidden wegen der Unterlängen: Display-Typografie läuft hier mit
 * line-height unter 1 (.94 bei .headline, .92 bei type-hero, .78 bei .big). Die
 * Zeilenbox ist dann FLACHER als die Glyphenfläche des Fonts (Ascent + Descent
 * liegen je nach Stack bei 1,12–1,20em), und die Schnittkante von hidden läuft
 * genau durch die Unterlängen — messbar 0,088em bei .94, 0,168em bei .78. Genau
 * das hat die „g" in „Werkzeug" und „Erfahrung" flach abgeschnitten.
 *
 * overflow-clip-margin schiebt NUR die Sichtkante nach außen. Das Layout, die
 * max-height-Budgets und die Messwerte des Fit-Skripts (scrollWidth /
 * scrollHeight arbeiten unter clip identisch weiter) bleiben unberührt — der
 * Weg über padding-bottom hätte dagegen jedes Höhenbudget verschoben.
 * .22em deckt den gemessenen Worst Case (.185em) mit Reserve ab. */
.fit{overflow:clip;overflow-clip-margin:.22em;overflow-wrap:break-word}`;
}

/**
 * Der Textfit aus den Vorlagen: misst statt zu raten.
 *
 * Die alte Heuristik in social-layouts.js hat aus der Zeichenzahl auf den
 * Schriftgrad geschlossen — bei "AUSSERGEWÖHNLICH" gegen "in in in in in in"
 * liegen dazwischen aber Welten. Diese Fassung verkleinert so lange, bis der
 * Text tatsächlich passt.
 *
 * `window.__fitReady` ist der Haltepunkt für render.js: ohne ihn entsteht der
 * Screenshot, bevor der Fit gelaufen ist, und die Überläufe sind zurück.
 */
export const FIT_SCRIPT = `<script>
function fitText(el){
  var cs=getComputedStyle(el);
  var start=parseFloat(el.dataset.start||cs.fontSize);
  var min=parseFloat(el.dataset.min||10);
  // Gegen die deklarierte Obergrenze messen, NICHT gegen die eigene Zeilenbox:
  // bei line-height unter 1 ist scrollHeight immer groesser als clientHeight,
  // und die Schleife schrumpft dann bis zum Minimum, obwohl nichts ueberlaeuft.
  var maxH=parseFloat(cs.maxHeight);
  el.style.fontSize=start+'px';
  var size=start,guard=0;
  function passt(){
    if(el.scrollWidth>el.clientWidth+1)return false;
    if(!isNaN(maxH)&&el.scrollHeight>maxH+1)return false;
    return true;
  }
  while(!passt()&&size>min&&guard<240){size-=.5;el.style.fontSize=size+'px';guard++}
}
function fitAll(){document.querySelectorAll('[data-fit]').forEach(fitText);window.__fitReady=true}
if(document.fonts&&document.fonts.ready){document.fonts.ready.then(fitAll).catch(fitAll)}else{fitAll()}
<\/script>`;
