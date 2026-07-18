# CI-Extraktion – Pipeline & Prompt-Struktur

## Pipeline-Übersicht

```
crawl.js (Playwright)
  ├─ Seiten laden: /, /ueber-uns, /produkte|leistungen, /kontakt, /impressum
  ├─ pro Seite: HTML speichern, Fullpage-Screenshot (PNG), Text extrahieren
  ├─ Assets sammeln: Logo-Kandidaten, og:image, alle <img> > 200px, Favicon
  └─ deterministisch: CSS-Variablen, font-family, Meta-Tags → raw-signals.json

extract.js (Claude API, 2 Calls)
  ├─ Call 1: Visual Identity (Screenshots + raw-signals.json)
  └─ Call 2: Verbal Identity + Firma + Produkte (Seitentexte)

merge.js
  └─ Ergebnisse + Asset-Pfade → ci-profile.json (gegen Schema validieren, z.B. ajv)
```

Zwei getrennte Calls, weil Vision-Input (Screenshots) und langer Text-Input sich sonst
gegenseitig Kontext wegfressen und die Aufgaben unterschiedliche Aufmerksamkeit brauchen.

---

## Call 1: Visual Identity

**Input:** 2–4 Screenshots (Homepage oben, Homepage Mitte, eine Unterseite) + raw-signals.json

**System Prompt:**

```
Du bist ein Brand-Analyst. Du analysierst Screenshots einer Firmenwebsite plus
technisch extrahierte Signale (CSS-Variablen, Font-Deklarationen) und erstellst
den Visual-Identity-Teil eines CI-Profils.

Regeln:
- Antworte AUSSCHLIESSLICH mit validem JSON nach dem vorgegebenen Schema.
  Kein Markdown, keine Backticks, kein Text davor oder danach.
- Die technischen Signale (raw_signals) sind die primäre Quelle für exakte
  Hex-Werte und Font-Namen. Die Screenshots dienen zur Priorisierung: Welche
  der gefundenen Farben ist tatsächlich die Primärfarbe? Welcher Font wird
  für Headlines verwendet?
- Wenn raw_signals und Screenshot widersprechen, vertraue dem Screenshot
  für die Gewichtung, den raw_signals für exakte Werte.
- Gib bei Unsicherheit niedrigere confidence-Werte an statt zu raten.
- Felder, die du nicht bestimmen kannst: null.
```

**User Message (Struktur):**

```
<raw_signals>
{JSON: css_variables, font_families, meta_theme_color, og_image, ...}
</raw_signals>

Analysiere die beigefügten Screenshots und die technischen Signale.
Erstelle das JSON-Objekt "visual_identity" nach diesem Schema:

<schema>
{visual_identity-Teil des Schemas hier einfügen}
</schema>

Zusätzlich: {"confidence": {"farben": 0-1, "fonts": 0-1}}
```

---

## Call 2: Verbal Identity, Firma, Produkte

**Input:** Bereinigte Seitentexte (pro Seite mit URL gelabelt), max. ~30k Tokens

**System Prompt:**

```
Du bist ein Brand- und Content-Analyst für B2B-Unternehmen im DACH-Raum.
Du analysierst die Texte einer Firmenwebsite und extrahierst Firmeninfos,
Produktinfos und die verbale Identität (Tone of Voice) für ein CI-Profil.

Regeln:
- Antworte AUSSCHLIESSLICH mit validem JSON nach dem vorgegebenen Schema.
- Tone-of-Voice-Bewertungen musst du im Feld "beschreibung" mit konkreten
  Beobachtungen aus dem Text begründen (welche Formulierungen, welche Muster).
- "typische_formulierungen": nur Formulierungen, die WÖRTLICH so oder sehr
  ähnlich auf der Website stehen – nichts erfinden.
- "no_gos_abgeleitet": leite aus dem Auftritt ab, was stilistisch NICHT
  passen würde (z.B. "Duzen" bei durchgängig förmlichem Sie-Auftritt).
- Produkte/Leistungen: fasse zusammen, erfinde keine Features. Wenn die
  Website nur Kategorien nennt, gib Kategorien an.
- Erfundene Fakten sind der schlimmste Fehler. Lieber null als Halluzination.
- Impressumsdaten (Rechtsform, Adresse) haben Vorrang vor Marketing-Texten.
```

**User Message (Struktur):**

```
<website_texte>
  <seite url="https://firma.de/">...</seite>
  <seite url="https://firma.de/ueber-uns">...</seite>
  <seite url="https://firma.de/leistungen">...</seite>
  <seite url="https://firma.de/impressum">...</seite>
</website_texte>

Erstelle ein JSON-Objekt mit den Keys "firma", "verbal_identity", "produkte"
nach diesem Schema:

<schema>
{entsprechende Schema-Teile}
</schema>

Zusätzlich: {"confidence": {"tone_of_voice": 0-1, "produkte": 0-1}}
```

---

## Deterministische Extraktion (crawl.js) – was NICHT ans LLM geht

```js
// Farben: CSS Custom Properties auslesen
const cssVars = await page.evaluate(() => {
  const styles = getComputedStyle(document.documentElement);
  const vars = {};
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) {
        if (rule.style) {
          for (const prop of rule.style) {
            if (prop.startsWith('--') && /color|primary|accent|brand/i.test(prop)) {
              vars[prop] = styles.getPropertyValue(prop).trim();
            }
          }
        }
      }
    } catch (e) { /* cross-origin sheets überspringen */ }
  }
  return vars;
});

// Häufigste computed colors von Buttons, Links, Headern
const computedColors = await page.evaluate(() => {
  const counts = {};
  document.querySelectorAll('a, button, h1, h2, header, [class*="btn"]').forEach(el => {
    const c = getComputedStyle(el);
    [c.color, c.backgroundColor].forEach(v => {
      if (v && v !== 'rgba(0, 0, 0, 0)') counts[v] = (counts[v] || 0) + 1;
    });
  });
  return counts;
});

// Fonts
const fonts = await page.evaluate(() => {
  const set = new Set();
  ['h1','h2','p','body','a'].forEach(sel => {
    document.querySelectorAll(sel).forEach(el =>
      set.add(el.tagName + ':' + getComputedStyle(el).fontFamily));
  });
  return [...set];
});
```

Zusätzlich `node-vibrant` über den Homepage-Screenshot laufen lassen →
dominante Palette als Cross-Check in raw_signals.

---

## Ablagestruktur pro Firma

```
/output/{firmen-slug}/
  ci-profile.json          ← das validierte Endprodukt
  raw-signals.json         ← deterministische Rohdaten (Debugging)
  /assets/
    logo/
    bilder/
    screenshots/
  /html/                   ← Roh-HTML pro Seite (Reproduzierbarkeit)
```

## Praxis-Hinweise

- **Cookie-Banner:** vor Screenshot wegklicken (Selektoren für Usercentrics,
  Cookiebot, Borlabs abdecken – deckt >80% deutscher KMU-Sites ab) oder per
  `page.addStyleSheet` ausblenden.
- **Seitenauswahl:** Sitemap.xml zuerst versuchen, sonst Navigation parsen und
  auf max. 6–8 Seiten begrenzen (Homepage, Über uns, 2–3 Leistungsseiten,
  Impressum reichen für CI).
- **Bilder-Filter:** nur Bilder > 200×200px und nicht aus /icons|/flags|tracking-
  Pixeln; og:image immer mitnehmen.
- **Schema-Validierung mit ajv** nach dem Merge; bei Validierungsfehler einen
  Retry-Call mit der Fehlermeldung an Claude ("Korrigiere dieses JSON: ...").
- **Modellwahl:** Sonnet reicht für beide Calls; Haiku nur, wenn du auf hohe
  Stückzahlen skalierst und Qualitätseinbußen beim Tone of Voice akzeptierst.
- **EU AI Act:** reine Analyse bestehender öffentlicher Inhalte, kein Art.-50-
  Thema – relevant wird's erst bei der Content-Generierung downstream.
