# CI Website Crawler & Leadmagnet-Pipeline (V2)

Extrahiert aus einer Firmenwebsite ein schema-validiertes **CI-Profil** (Visual Identity, Verbal Identity, Firmendaten inkl. Geschäftsführung, Produkte, Assets mit Herkunft) und erzeugt daraus ein **Marketing-Starterpaket**: Strategie, 4-Wochen-Contentplan, 9 plattformspezifische Social Posts mit gerenderten Motiven und Visitenkarten-Entwürfe.

```
crawl.js (Playwright)                                  ── Stufe 1
  ├─ Seiten laden: /, /ueber-uns, /leistungen|produkte, /kontakt, /impressum (max. 7)
  ├─ pro Seite: HTML, Fullpage-Screenshot, bereinigter Text
  ├─ Assets auf JEDER Seite (Auto-Scroll für Lazy-Loading), mit Metadaten:
  │    Quelle-URL, Fundseite, Alt-Text, Maße; Download größenpriorisiert
  └─ deterministisch: CSS-Variablen, computed colors, Fonts, node-vibrant → raw-signals.json

extract.js (Claude API, 4 Calls mit Structured Outputs) ── Stufe 2
  ├─ Call 1: Visual Identity   (Screenshots + raw-signals.json)
  ├─ Call 2: Firma + Personen  (Impressum/Kontakt/Über-uns priorisiert budgetiert)
  ├─ Call 3: Produkte          (Leistungsseiten)
  └─ Call 4: Verbal Identity   (Homepage/Über-uns/Leistungen)

merge.js                                               ── Stufe 3
  └─ Ergebnisse + Asset-Pfade → ci-profile.json (ajv als zweite Validierungsschicht)

derive.js  (deterministisch, kein LLM)                 ── Stufe 4
  └─ Assumption Engine: Fakten (mit Belegen) / Ableitungen / Defaults getrennt,
     Kanal-Scores, Content-Pillars → strategy/marketing-input.json

generate.js (Claude API, 2 Calls mit Structured Outputs) ── Stufe 5
  ├─ Call A: Strategie + 12er-Contentplan (4x je Kanal)
  ├─ Call B: 12 Social Posts (4x LinkedIn / Instagram / Facebook) — einer je Contentplan-Eintrag, mit Datum
  └─ deterministisch: Visitenkarten-Daten + QA-Report (needs_review)

render.js (Playwright + OpenRouter)                    ── Stufe 6
  └─ 12 Social-Motive (1080x1080 PNG, KI-generiert mit HTML-Fallback), Visitenkarten
     (Vorder-/Rückseite mit QR), Pitch-Deck (inkl. 4-Wochen-Kalender), HTML-Report
```

## Setup

```bash
npm install
npx playwright install chromium
```

API-Key in die Datei `.env` im Projektordner eintragen (Vorlage liegt bereits da):

```
ANTHROPIC_API_KEY=sk-ant-...
# Optional: KI-Bildgenerierung der Social-Motive (OpenRouter Image API).
# Ohne Key rendert die Pipeline die Motive über den HTML-Fallback.
OPENROUTER_API_KEY=sk-or-...
```

Die `.env` steht in `.gitignore` und landet nicht in git. Alternativ funktioniert ein aktives `ant auth login`-Profil ohne Key (das SDK löst Credentials automatisch auf).

## Nutzung

Komplette Pipeline (Crawl → Profil → Starterpaket) in einem Lauf:

```bash
npm start -- https://firma.de
```

Nur das CI-Profil (ohne Marketing-Downstream):

```bash
npm run profile -- https://firma.de
```

Einzelschritte (z.B. um Prompts zu iterieren, ohne neu zu crawlen):

```bash
npm run crawl -- https://firma.de            # → output/firma-de/
npm run extract -- output/firma-de           # → extraction-*.json (4 Dateien)
npm run merge -- output/firma-de             # → ci-profile.json (validiert)
npm run derive -- output/firma-de            # → strategy/marketing-input.json
npm run generate -- output/firma-de          # → marketing-package.json (KI)
npm run render -- output/firma-de            # → rendered/ (PNGs + HTML-Report)
npm run package -- output/firma-de           # derive + generate + render in einem
```

**Offline-Testmodus** (deterministisch, ohne API-Kosten — nur für Entwicklung/Rendering-Tests, Texte sind markierte Platzhalter):

```bash
npm run package -- output/firma-de --offline
```

Wichtig: Es gibt **keinen stillen Fallback** — schlägt die KI-Generierung fehl, bricht die Pipeline mit Fehler ab, statt unbemerkt Template-Texte auszuliefern.

## Ablagestruktur pro Firma

```
output/{firmen-slug}/
  ci-profile.json            ← validiertes CI-Profil (Schema V2)
  raw-signals.json           ← deterministische Rohdaten (Debugging)
  pages.json                 ← URLs + bereinigte Texte
  assets.json                ← Asset-Pfade inkl. Bild-Metadaten (Quelle, Fundseite, Alt, Maße)
  extraction-visual.json     ← Roh-Antwort Call 1
  extraction-firma.json      ← Roh-Antwort Call 2 (inkl. personen + belege)
  extraction-produkte.json   ← Roh-Antwort Call 3
  extraction-verbal.json     ← Roh-Antwort Call 4
  marketing-package.json     ← komplettes Starterpaket
  strategy/
    marketing-input.json     ← Assumption Engine: Fakten/Ableitungen/Defaults
    marketing-strategy.json
  content/
    content-plan.json        ← 12 Einträge / 4 Wochen
    social-posts.json        ← 12 Posts (4x je Kanal, mit Datum), status: needs_review
  design/
    business-cards.json      ← je erkannter Person (nur belegte Kontaktdaten)
  qa/
    qa-report.json           ← automatische Checks + Warnungen
  rendered/
    marketing-starter-kit.html
    render-manifest.json
    social/*.png             ← 12 Motive, 1080x1080
    business-cards/*.png     ← Vorder-/Rückseite pro Person
  assets/  html/             ← wie bisher (Logos, Bilder, Screenshots, Roh-HTML)
```

## Schema V2 — die wichtigsten Änderungen

- **Strikt:** überall `required` + `additionalProperties: false`; unbekannte Werte sind explizit `null`.
- **`firma.personen[]`:** Geschäftsführung/Ansprechpersonen mit wörtlichem `textbeleg` und `quelle_url`. Kontaktdaten werden **niemals** aus Namensmustern konstruiert.
- **`firma.belege[]`:** Quellenbelege (wörtliches Zitat + URL) für jede faktische Aussage (Zahlen, Zertifikate, USPs). Downstream gilt: Zahlen nur verwenden, wenn belegt.
- **`assets.bilder[]`:** Objekte mit `pfad`, `quelle_url`, `quelle_seite`, `alt_text`, `breite`, `hoehe` statt bloßer Pfade.
- **`assets.logo[]`:** ebenfalls Objekte (`pfad`, `quelle_url`, `quelle_seite`, `alt_text`, `breite`, `hoehe`, `rolle`). Erst die `quelle_url` erlaubt es, die vom LLM erkannte `visual_identity.logo.primaer_url` einer heruntergeladenen Datei zuzuordnen — vorher war die Logowahl schlicht `assets.logo[0]`, also das erste Fundstück in DOM-Reihenfolge. Altbestände hebt `tools/backfill-logos.mjs` ohne Re-Crawl auf dieses Format.

## Technik-Notizen

- **Structured Outputs** (`output_config.format`) erzwingen schema-konformes JSON direkt bei der Generierung — der frühere tolerante Parser und der Reparatur-Call sind entfallen. AJV bleibt als zweite Schicht für Constraints, die die API nicht prüft (`minItems`, `minimum`, …).
- **Union-Limit:** Structured Outputs erlaubt max. 16 Union-Typen (z.B. `["string","null"]`) pro Schema. `lib/llm.js` entfernt Nullables deshalb für die API (`denullifySchema`) und normalisiert die `""`/`0`-Sentinels im Ergebnis zurück zu `null` (`emptyToNull`).
- **Prompt-Injection:** Alle Systemprompts, die Website-Inhalte sehen, enthalten die Untrusted-Data-Regel (`lib/llm.js`).
- **Logowahl** (`lib/logo.js`): `resolveLogo()` ordnet `visual_identity.logo.primaer_url` über `quelle_url` einer Datei zu, sonst greift die Wortmarken-Heuristik (Seitenverhältnis ≥ 1,8, größte Fläche). Der Auswahlgrund steht in `asset_selection.logo_source`; entscheidet nur die letzte Stufe, schlägt der QA-Check `Logo aufgelöst` an. Hell-/Dunkel-Fassungen werden bevorzugt als eigene Dateien genutzt statt per Filter erzeugt.
- **Bildpool** (`lib/layout.js`): `imagePool()` schließt Fremdmarken aus (Marken-Marker in Pfad/alt_text, eigene Namenstokens vorher entfernt), dazu SVG, Kleinstbilder und extreme Proportionen. Die Fundseiten-Kategorie ist bewusst nur ein Signal für den Prompt, kein Ausschluss — „Referenzen" heißt beim Ingenieurbüro eigene Projektfotos und beim Sensorhersteller Kundenlogos. Alle Ausschlüsse stehen mit Grund in `qa-report.json` unter `bildpool`.
- **Bild-Katalog** (Vision-Call, Haiku): vor der Post-Generierung beurteilt ein günstiger Vision-Call jedes Poolbild (`brauchbar`, `motiv`, `eignung`, `qualitaet`). Das Textmodell wählt daraus begründet aus (`visual.bild_begruendung`); die Rotation aus `assignLayouts()` füllt nur noch den Rest auf.
- **Akzentflächen** (`render.js`): ein Akzent wird nur dann Vollfläche, wenn er das verträgt — hochchromatisch UND hell (HSV-Sättigung > 0,6 und relative Luminanz > 0,65) disqualifiziert Neon-CTA-Töne als 1080×1080-Fläche, nicht aber ein tiefes Markenrot.
- **Zeichenbudgets pro Kategorie:** Jeder Extraktions-Call bekommt nur seine relevanten Seiten (Impressum/Kontakt zuerst für den Firma-Call) — lange Leistungsseiten können das Impressum nicht mehr verdrängen.
- **TLS-tolerant:** Der Crawler analysiert auch Websites mit Zertifikatsfehlern (`ignoreHTTPSErrors`; Downloads laufen über den Playwright-Request-Context).
- **Fonts im Rendering:** Extrahierte Font-Namen werden als CSS-Stack gesetzt, erkannte Google-Fonts-Stylesheets eingebunden; lizenzierte Font-Dateien werden nicht verteilt (Fallback-Stack greift).

## Bekannte Limitationen / nächste Schritte

- Visuelle QA (Kontrast, Textüberlauf, Logo-Verzerrung, QR-Lesbarkeit) ist noch nicht automatisiert — alle Assets tragen `needs_review`.
- `marketing-brief.json` (manueller Input: Ziele, Zeitraum, Fokus-Produkte) und der Premium-Modus sind als Phase 2 geplant.
- Bei hohen Stückzahlen: Prompt Caching und Batch-API prüfen.

## Konfiguration

| Env-Var | Default | Zweck |
|---|---|---|
| `ANTHROPIC_API_KEY` | – | API-Key (Pflicht, sofern kein `ant`-Profil aktiv) |
| `ANTHROPIC_MODEL` | `claude-sonnet-5` | Modell für alle Extraction-/Generate-Calls |
| `OPENROUTER_API_KEY` | – | KI-Bildgenerierung der Social-Motive (optional; ohne Key HTML-Fallback) |
| `OPENROUTER_IMAGE_MODEL` | `google/gemini-2.5-flash-image` | Bildmodell für die Social-Creatives (OpenRouter Image API) |

## Hinweise

- **Cookie-Banner** werden per CSS ausgeblendet und – wo möglich – über den *Ablehnen*-Button geschlossen (Usercentrics, Cookiebot, Borlabs, OneTrust, Complianz u.a.). Es wird bewusst **kein Consent erteilt**.
- **Seitenauswahl:** `sitemap.xml` zuerst, sonst interne Links der Homepage; kategorisiert nach Über-uns / Leistungen / Kontakt / Impressum / Referenzen.
- **Schema-Validierung:** schlägt sie fehl, wird das unvalidierte Profil als `ci-profile.invalid.json` gesichert und `merge.js` bricht mit Fehlercode ab.
- **Datensparsamkeit:** Personenbezogene Daten stammen ausschließlich aus öffentlichen Pflichtangaben (Impressum/Team-Seiten) und werden nur mit Beleg übernommen.
