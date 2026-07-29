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
     (Vorder-/Rückseite mit QR), Pitch-Deck (inkl. 4-Wochen-Kalender), HTML-Report,
     Landingpage-Ordner

brief.js (Claude API + Playwright)                     ── Stufe 7
  └─ Akquise-Brief als A4-PDF (4 Seiten, DIN 5008, Immersive-Markets-CI):
     S1 Anschreiben · S2 Social Media · S3 Druck & Ausstattung · S4 SEO,
     jede Seite mit Auszug-Zähler und QR-Fußleiste zur Landingpage.
     Dazu Nachfass-Mail und Telefonnotiz.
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
npm run render -- output/firma-de            # → rendered/ + landing/ + brief/
npm run brief -- output/firma-de             # → brief/ (nur den Brief neu erzeugen)
npm run package -- output/firma-de           # derive + generate + render in einem
npm run deploy -- output/firma-de            # landing/ → <WEBSITE_DIR>/public/firma-de/
npm run briefe                               # alle Brief-PDFs → output/Briefe zum Drucken/
```

### Landingpage ausliefern (Stufe 8)

Der `landing/`-Ordner enthält **zwei Startseiten** mit identischem Inhalt:

| Datei | Pfade | wofür |
|---|---|---|
| `index.html` | relativ (`downloads/…`) | lokale Vorschau per Doppelklick |
| `index.web.html` | absolut (`/<slug>/downloads/…`) | die Version für den Server |

Grund für die absolute Variante: liefert der Server die Seite ohne abschließenden Slash
aus (`https://domain.de/firma-de`), löst der Browser relative Pfade gegen die Domain-Root
auf — Bilder und Downloads laufen dann ins Leere. Preis dafür: der Ordner **muss** exakt
unter `/<slug>/` liegen, weshalb lokal die relative Variante bleibt.

```bash
npm run deploy -- output/firma-de                    # nutzt WEBSITE_DIR aus .env
npm run deploy -- output/firma-de --site /pfad/repo  # oder Pfad direkt angeben
npm run package -- output/firma-de --deploy          # Bauen + Kopieren in einem Rutsch
```

`deploy.js` legt `<WEBSITE_DIR>/public/<slug>/` an (inklusive `public/`, falls es dort
noch keins gibt), ersetzt einen vorhandenen Stand vollständig, macht aus `index.web.html`
die `index.html` und lässt `README-DEPLOY.txt` weg. Zeigt `--site`/`WEBSITE_DIR` nicht auf
ein Repo (kein `package.json`, `astro.config.*` oder `.git`), bricht das Kommando ab statt
irgendwo einen `public/`-Ordner anzulegen. Committen und Pushen im Website-Repo bleibt ein
bewusst manueller Schritt; das Kommando gibt die passende git-Zeile aus.

### Druckstapel der Briefe

`npm run briefe` sammelt alle fertigen Akquise-Briefe — nur die PDFs — in
`output/Briefe zum Drucken/` und schreibt eine `_uebersicht.txt` dazu (Empfänger, Firma,
Gültigkeitsdatum des Links pro Brief). Der Ordner wird dabei neu aufgebaut, ist also immer
ein exaktes Abbild der vorhandenen Briefe. `npm run package` trägt den frisch erzeugten
Brief automatisch nach, ohne die anderen anzufassen.

### Akquise-Brief (Stufe 7)

`render.js` erzeugt am Ende automatisch den Erstkontakt-Brief. Er richtet sich an die
erste im Impressum belegte Person mit Entscheider-Funktion; gibt es keine, geht er an
„Sehr geehrte Damen und Herren". Der Brief nennt `https://www.immersive-markets.de/<slug>` —
also **denselben Slug wie der Ausgabeordner** — und sagt zu, dass die Seite 35 Tage lang
abrufbar ist (`lead-window.json` ist die gemeinsame Quelle für Brief und Landingpage).

```bash
npm run brief -- output/firma-de --nur-pdf   # nur neu rendern (kein API-Call)
```

`--nur-pdf` ist der Weg, um Anrede oder Anschrift von Hand zu korrigieren: Werte in
`brief/brief.json` ändern, dann neu rendern.

Jede Tatsachenbehauptung über die Zielfirma muss auf eine ID aus dem Belegkatalog
(`FACT:` aus `derive.js`, `PROD:` aus dem CI-Profil, `SEO:` aus dem Audit) zeigen.
Nicht auflösbare Aussagen werden verworfen und im QA-Report vermerkt; bleibt zu wenig
übrig, bricht der Schritt ab.

> **Erst pushen, dann drucken.** Der Link im gedruckten Brief funktioniert erst, wenn
> `output/<slug>/landing/` als `/<slug>/` auf der Website liegt. Ein gedruckter Brief mit
> 404-Link ist nicht mehr korrigierbar. Im Offline-Modus wird der Brief bewusst
> übersprungen — Platzhaltertext darf nie auf Papier landen.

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
  lead-window.json           ← Erstelldatum + „abrufbar bis" (Brief == Landingpage)
  brief/
    brief.json               ← Empfänger, Anschrift, Brieftext (von Hand korrigierbar)
    brief-<slug>.pdf         ← 4 Seiten A4, druckfertig, DIN 5008
    brief-seite1.png         ← Sichtkontrolle ohne PDF-Viewer
    nachfass-mail.txt        ← Mail für die Wiedervorlage
    telefonnotiz.md          ← Gesprächspunkte für den Nachfassanruf
  landing/                   ← upload-fertige Kunden-Landingpage (noindex)
    index.html               ← relative Pfade, für die lokale Vorschau
    index.web.html           ← absolute Pfade, wird beim Deploy zur index.html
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
- **Social-Profile deterministisch:** `crawl.js` sammelt Outbound-Links auf
  LinkedIn/Instagram/Facebook/YouTube/Xing/TikTok ein (`lib/social-links.js`,
  Share-Buttons und Plattform-Startseiten werden verworfen) und `merge.js`
  schreibt sie nach `firma.kontakt.social` — der Fund gewinnt gegen die
  LLM-Extraktion, die nur Fließtext sieht und `href`-Attribute nie kennt.
  Der Befund lautet deshalb konsequent „von der Website aus nicht verlinkt",
  nie „nicht vorhanden".
- **Logo auf hellem Grund:** `lib/logo-tone.js` rastert das Logo und misst die
  Pixel. Nur wenn fast alle sichtbaren Pixel hell sind, wird es für Briefbogen,
  Flyer und Visitenkarte abgedunkelt. Farbangaben im SVG zu zählen lag bei
  Logos mit weißer Aussparungsschrift falsch (schwarzer Klotz im Druck).
- **Ein Briefraster für beide Seiten:** `lib/din5008.js` liefert Falzmarken,
  Lochmarke, Anschriftfeld auf Fensterposition und Infoblock — genutzt vom
  Akquise-Anschreiben (IM-Farben) und vom Kunden-Briefbogen (Kundenfarben).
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
| `IM_LANDING_BASE` | `https://www.immersive-markets.de` | Basis-URL der Lead-Landingpages (im Brief gedruckt) |
| `WEBSITE_DIR` | – | Wurzelverzeichnis des Website-Repos (Ziel von `npm run deploy`) |

## Hinweise

- **Cookie-Banner** werden per CSS ausgeblendet und – wo möglich – über den *Ablehnen*-Button geschlossen (Usercentrics, Cookiebot, Borlabs, OneTrust, Complianz u.a.). Es wird bewusst **kein Consent erteilt**.
- **Seitenauswahl:** `sitemap.xml` zuerst, sonst interne Links der Homepage; kategorisiert nach Über-uns / Leistungen / Kontakt / Impressum / Referenzen.
- **Schema-Validierung:** schlägt sie fehl, wird das unvalidierte Profil als `ci-profile.invalid.json` gesichert und `merge.js` bricht mit Fehlercode ab.
- **Datensparsamkeit:** Personenbezogene Daten stammen ausschließlich aus öffentlichen Pflichtangaben (Impressum/Team-Seiten) und werden nur mit Beleg übernommen.
