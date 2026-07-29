# Maßnahmenpaket — Website-Crawler / Leadmagnet-Pipeline

Stand: 2026-07-25 · Basis: Code-Review + visuelle Prüfung der Outputs von 12 Firmen
Ziel: Das System so weit bringen, dass die Auslieferung ohne manuelle Nachkontrolle
agenturwürdig ist — und aus dem Leadmagnet ein Produkt wird, das 990 €/Monat trägt.

**Lesart jeder Maßnahme:** `Befund` = was konkret bricht (mit Belegstelle) ·
`Warum` = geschäftlicher Grund · `Umsetzung` = konkrete Änderung ·
`Fertig, wenn` = überprüfbares Abnahmekriterium.

**Priorität:** `P0` = Auslieferungssperre, solange offen · `P1` = Qualitätsschleife,
die manuelle Nachkontrolle ersetzt · `P2` = Produktisierung (Retainer-fähig) ·
`P3` = Hygiene/Governance.

---

## Übersicht

| ID | Maßnahme | Prio | Aufwand | Wirkung |
|---|---|---|---|---|
| M1 | Logo korrekt auflösen (URL→Datei-Mapping) | P0 | 3–4 h | Jedes Asset trägt endlich das echte Logo |
| M2 | Bildpool kuratieren (Dritt-Logos raus) | P0 | 4–6 h | Keine Fremdmarken auf Kundenmotiven |
| M3 | Bild-Text-Passung per Vision-Call | P0 | 4 h | Motive statt Bildrotation |
| M4 | Deck-Inhaltsverzeichnis: Grid-Fix | P0 | 15 min | Folie 2 zählt wieder 01–08 |
| M5 | Akzentfarben-Flächenbudget | P0 | 2 h | Kein Neon-Vollflächen-Pharma-Post |
| M6 | Echtes Text-Fitting (Messung statt Schätzung) | P1 | 6–8 h | Keine Abschneider, kein A4-Überlauf |
| M7 | Visuelle QA mit Auto-Repair | P1 | 2–3 T | Ersetzt die manuelle Sichtprüfung |
| M8 | Seitenauswahl scoren statt regexen | P1 | 1–1,5 T | Faktenbasis statt Blogartikel |
| M9 | Pflichtseiten-Beschaffung (Impressum/Kontakt) | P1 | 4 h | Rechtsangaben vorhanden |
| M10 | Fonts real einbinden | P1 | 1 T | CI-Bruch Nr. 2 behoben |
| M11 | Golden-File-Tests auf Offline-Modus | P1 | 1 T | Regressionen fallen auf |
| M12 | Visitenkarte + Flyer-Footer nachziehen | P1 | 4 h | Print-Stücke wirken gestaltet |
| M13 | Retry mit Fehler-Feedback | P1 | 1 h | Halber Preis, doppelte Trefferquote |
| M14 | Extraktion parallelisieren | P1 | 1 h | Laufzeit ca. halbiert |
| M15 | Prompt Caching | P1 | 2–3 h | 30–40 % Input-Kosten weg |
| M16 | Run-Manifest: Kosten, Tokens, Dauer | P2 | 4 h | Marge wird messbar |
| M17 | Persistenz in Postgres | P2 | 2–3 T | Voraussetzung für Skalierung |
| M18 | Wiederkehrender Content-Lauf | P2 | 3–5 T | Macht den Retainer lieferbar |
| M19 | Freigabe-/Review-Oberfläche | P2 | 3–5 T | Löst das Versprechen „menschliche Freigabe" ein |
| M20 | Angebot erweitern: SEO-Artikel, Newsletter, Reel-Skripte | P2 | 2–3 T | Trifft die Agentur-Umsatzträger |
| M21 | Code-Struktur: Monolithen auflösen, Design-Tokens | P3 | 2–3 T | Änderungskosten sinken dauerhaft |
| M22 | Schema-Chirurgie ersetzen | P3 | 1 T | Keine stillen Schema-Brüche |
| M23 | README, Repo-Hygiene, robots.txt, Rechtsrahmen | P3 | 1 T | Sauberer Betrieb, kalkuliertes Risiko |

Gesamtaufwand P0 + P1: **ca. 10–12 Arbeitstage**. Danach ist die Auslieferung ohne
Nachkontrolle vertretbar.

---

# Teil A — P0: Auslieferungssperre

Solange M1–M5 offen sind, versendet jeder Lauf sichtbare Fehler. Diese fünf zuerst,
in dieser Reihenfolge.

## M1 · Logo korrekt auflösen

**Befund.** [derive.js:283](derive.js:283) nimmt `asArray(profile.assets?.logo)[0]` —
also das erste `<img>`, das die DOM-Heuristik in [crawl.js](crawl.js) findet. Bei
BROSA ist das `assets/logo/logo-1.svg`, ein 24×24-Icon (ein Pfeil). Das echte
Wortmarken-SVG liegt als `logo-6.svg` (194×33) daneben. Das LLM hat den richtigen
Pfad längst erkannt — `visual_identity.logo.primaer_url` = `brosa-logo.svg` — aber
`assets.json` speichert für Logos **keine Quell-URL**, also existiert kein Mapping
URL→Datei. Folge: Pfeil-Icon als Firmenlogo auf Flyer, Visitenkarte, allen neun
Social-Motiven, Deck und Landingpage.

**Warum.** Das ist der sichtbarste Fehler im ganzen System und der teuerste
Ein-Zeilen-Bug. Ein falsches Logo entwertet jedes andere Qualitätsargument.

**Umsetzung.**
1. `crawl.js`, Logo-Download-Schleife: statt `assets.logo.push(pfad)` Objekte
   schreiben — `{ pfad, quelle_url, breite, hoehe }`. Maße für SVG aus
   `width`/`height`/`viewBox` parsen, für Raster aus dem Downloadpuffer.
2. `ci-profile.schema.json`: `assets.logo.items` von `{"type":"string"}` auf ein
   neues `$defs/logo_asset` heben (`pfad` required, Rest nullable). `merge.js`
   (`normalizeBilder`-Muster) analog um `normalizeLogos()` ergänzen, damit alte
   Profile weiter validieren.
3. Neue Funktion `resolveLogo(profile)` in `lib/` — Auswahl in dieser Reihenfolge:
   a) `quelle_url` === `visual_identity.logo.primaer_url` (exakt, dann normalisiert
      ohne Query/Protokoll), b) `quelle_url` in `visual_identity.logo.varianten`,
      c) Heuristik: Seitenverhältnis ≥ 1,8 **und** größte Fläche (Wortmarken sind
      breit, Icons quadratisch), d) erstes Element (heutiges Verhalten).
   In `derive.js:283` einsetzen; `asset_selection.logo_source` mit dem
   Auswahlgrund mitschreiben (Debuggability).
4. Hell/Dunkel-Variante: `logoNeedsDarkening()` aus [render.js:154](render.js:154)
   auf alle Kandidaten anwenden und pro Profil `logo_hell` / `logo_dunkel`
   bereitstellen. Die weiße Logo-Platte in
   [social-layouts.js:47](social-layouts.js:47) wird dadurch zur Ausnahme statt zur
   Regel.

**Fertig, wenn.** Für alle 12 Bestandsordner liefert `resolveLogo()` das
Wortmarken-Asset; ein QA-Check `Logo aufgelöst` protokolliert Pfad + Auswahlgrund und
schlägt fehl, wenn nur über Stufe (d) entschieden wurde.

## M2 · Bildpool kuratieren

**Befund.** `linkedin-01.png` (BROSA) zeigt großflächig das Logo von **VOLKAN
„crafted technology"** — ein Referenzlogo von der Referenzenseite — unter der
Headline „700 % Überlastschutz". `imagePool()` in
[lib/layout.js:79](lib/layout.js:79) filtert nur nach Größe (> 600 px) und
Datei-Existenz.

**Warum.** Ein Post mit der Marke eines Dritten ist nicht „needs_review", er ist
unbrauchbar — und im Zweifel markenrechtlich heikel.

**Umsetzung.** `imagePool()` um harte Ausschlusskriterien erweitern:
- `alt_text` oder `pfad`/`quelle_url` matcht `/logo|partner|referen|kunde|award|zertifikat|siegel/i`
- `quelle_seite` ist die Referenzen-/Partnerseite (Kategorie aus `pages.json`
  durchreichen — `categorize()` in [extract.js:35](extract.js:35) dafür nach
  `lib/pages.js` ziehen und in beiden Stufen nutzen)
- Fläche < 0,3 MP oder Seitenverhältnis außerhalb 0,5–2,0
- SVG grundsätzlich raus (Logos, keine Motive)
- Farbarmut als Logo-Indikator: Anteil der drei häufigsten Farben > 90 % (per
  `node-vibrant`-Palette, ist schon Dependency)

Die Ausschlussgründe pro Bild in `qa-report.json` protokollieren — du willst sehen,
warum ein Pool leer bleibt.

**Fertig, wenn.** Kein Bild mit Fremdlogo mehr im Pool der 12 Bestandsordner;
`expectedLayoutCount()` fällt bei leerem Pool korrekt auf die typografischen
Archetypen zurück (funktioniert heute schon).

## M3 · Bild-Text-Passung per Vision-Call

**Befund.** Nach M2 ist der Pool sauber, aber die Zuordnung bleibt Rotation:
`assignLayouts()` verteilt Bilder per Cursor über die Posts. Der QA-Report sagt es
selbst — *„Bildzuordnung für 4 Motiv(e) automatisch verteilt … kein inhaltlicher
Bezug zwischen Bild und Aussage geprüft"* (bei EPS, Vetter, TM, Rauh, Pfeiffer).

**Warum.** Genau diese Passung ist der Unterschied zwischen „automatisiert" und
„gestaltet". Sie kostet Cent und wirkt wie ein Designer.

**Umsetzung.** Ein zusätzlicher Vision-Call **vor** `generatePosts()`: die bis zu
12 Poolbilder als Thumbnails (256 px, reicht) plus `alt_text` an das Modell, Rückgabe
per Structured Output: `{ pfad, brauchbar: bool, motiv: string, eignung: string[],
qualitaet: 1-5 }`. Ergebnis als `<bild_katalog>` in den Posts-Prompt geben statt der
rohen `bilderListe()` aus [generate.js:116](generate.js:116) — das Modell wählt dann
begründet. `assignLayouts()` behält die Rotation nur als Auffüllung für Posts, die
kein begründetes Pick haben, und schreibt `bild_begruendung` in den QA-Report.
Als Model reicht Haiku; Kosten pro Firma im einstelligen Cent-Bereich.

**Fertig, wenn.** Bei mindestens 3 der 9 Posts steht eine inhaltliche Begründung für
die Bildwahl; die Warnung „automatisch verteilt" erscheint nur noch für den Rest.

## M4 · Deck-Inhaltsverzeichnis: Grid-Fix

**Befund.** [deck-slides.js:178](deck-slides.js:178) ordnet die Kapitel manuell für
Row-Flow um (`const order = [0, 4, 1, 5, 2, 6, 3, 7]`), das Grid darüber
(Zeile 193) nutzt aber `grid-auto-flow: column`. Doppelte Transposition. Folie 2 des
Kundendecks liest in der linken Spalte **01, 05, 02, 06**.

**Warum.** Erster inhaltlicher Eindruck des Pitch-Decks. 15 Minuten Arbeit.

**Umsetzung.** Eine der beiden Umordnungen entfernen — sauberer:
`order`-Array löschen und über `chapters.entries()` iterieren, `grid-auto-flow:
column` behalten (füllt Spalte 1 mit 01–04, Spalte 2 mit 05–08). Die
Highlight-Bedingung `idx === 0` bleibt korrekt.

**Fertig, wenn.** `inhalt-preview.png` zeigt links 01–04, rechts 05–08.

## M5 · Akzentfarben-Flächenbudget

**Befund.** `instagram-01.png` (Vetter Pharma) ist eine vollflächige Neongrün-Fläche
(`#bfff00`). Der Wert ist korrekt extrahiert — es ist Vetters CTA-Akzent — aber
`paletteFor("akzent", theme)` in [render.js:126](render.js:126) setzt ihn als
`surface`, also 1080×1080 Vollfläche.

**Warum.** Akzente sind per Definition Akzente. Für ein Pharmaunternehmen ist die
Neonfläche ein Designfehler, den jeder Marketingverantwortliche sofort sieht.

**Umsetzung.** In `paletteFor()` eine Sättigungs-/Helligkeitsprüfung ergänzen: Ist
der Akzent hochchromatisch (HSL-Sättigung > 0,6) **oder** sehr hell
(Luminanz > 0,6), wird er nicht `surface`, sondern nur Akzentelement — als Fläche
kommt dann `tint(theme.primary, 0.88)` (Pfad existiert schon als Fallback).
Zusätzlich in den Archetypen mit Akzentfläche einen Flächendeckel: Akzent nur auf
Balken/Blöcken/Chips, nie ganzflächig.

**Fertig, wenn.** Kein Motiv der 12 Bestandsordner hat eine Vollfläche mit
Sättigung > 0,6; die Akzentwirkung bleibt auf Chips/Balken sichtbar.

---

# Teil B — P1: Die Qualitätsschleife

M6–M7 sind der eigentliche Wettbewerbsvorteil: Sie ersetzen die manuelle
Sichtprüfung, die dich sonst pro Kunde 20–30 Minuten kostet und deine Marge frisst.

## M6 · Echtes Text-Fitting

**Befund.** `fit()` in [social-layouts.js:23](social-layouts.js:23) schätzt
Schriftgrade aus der Zeichenzahl (`n <= 24 ? base : …`). Folgen: Vetter-Motiv endet
mit „…Nachhaltigkeit; fundi…", der BROSA-Flyer schneidet den Footer am A4-Rand ab
(„D-88069 Tettnang" halb sichtbar).

**Warum.** Abgeschnittener Text ist das klassische Erkennungsmerkmal generierter
Assets. Du renderst bereits im Browser — die Messung ist geschenkt.

**Umsetzung.** Neue Funktion `fitToBox(page, selector, { min, max })` in `render.js`:
Seite setzen, dann im Browser binäre Suche über die Schriftgröße gegen
`el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth` (5–7
Iterationen, alles in einem `page.evaluate`). Auf `h1`/`p` der Social-Motive und auf
die Flyer-/Briefbogen-Blöcke anwenden. `fit()` bleibt als Startwert für die Suche —
das spart Iterationen. Zusätzlich in [render.js](render.js) A4-Overflow prüfen
(`body.scrollHeight > A4_PX.height`) und den Kontaktblock notfalls verkleinern statt
abzuschneiden.

**Fertig, wenn.** Kein Element in den gerenderten PNGs/PDFs überläuft seinen
Container; ein automatischer Check protokolliert Ist-/Sollhöhe pro Asset.

## M7 · Visuelle QA mit Auto-Repair

**Befund.** `buildQa()` in [generate.js:678](generate.js:678) prüft 13 Dinge —
Postanzahl, Pillar-IDs, `based_on`-Referenzen, Ziffern in KPIs. Alles Metadaten.
Kein Check auf Kontrast, Textüberlauf, Logo-Integrität, Bildeignung oder
QR-Lesbarkeit. Deshalb melden **alle 12 Firmen „alles grün"**, während der Pfeil als
Logo ausgeliefert wird. Das ist die zentrale Strukturlücke des Systems.

**Warum.** Ohne diese Schleife bist du dauerhaft der manuelle Prüfer im eigenen
Produkt — und damit nicht günstiger als eine Agentur, nur schneller.

**Umsetzung.** Zwei Stufen, nach dem Rendern in [render.js](render.js):
1. **Deterministisch (billig, immer):** pro Asset im DOM messen — Overflow (M6),
   WCAG-Kontrast Text/Fläche (`contrast()` existiert bereits in
   [render.js:104](render.js:104)), Logo-Bounding-Box (nicht verzerrt, nicht
   < 40 px, nicht > 25 % der Fläche), Bild-Seitenverhältnis nach `object-fit: cover`
   (kein extremer Crop), QR-Code per `jsQR`-Decode aus dem gerenderten PNG
   zurücklesen.
2. **Vision-Pass (ein Call über alle 9 Motive als Kontaktabzug):** „Welche Motive
   wirken nicht professionell, und warum?" mit Structured Output
   `{ id, verdict: ok|repair|reject, issue }`.

**Auto-Repair-Schleife:** Bei `repair` gezielt eine Stellschraube ändern — Schriftgrad
runter, Colorway wechseln, Layout auf typografischen Archetyp wechseln, Bild
tauschen — und **nur dieses Asset** neu rendern. Maximal 2 Runden pro Asset, danach
`reject` und harter Abbruch mit Bericht (passt zur bestehenden
„kein stiller Fallback"-Regel). Ergebnisse in `qa/visual-qa.json`.

**Fertig, wenn.** Ein Lauf über alle 12 Bestandsordner endet entweder mit
„0 Befunde" oder mit einem Bericht, der jeden Befund benennt — und die bekannten
Fehler (Pfeil-Logo, Fremdlogo, Neonfläche, „fundi…") hätte die Schleife alle
gefunden. Das ist der Regressionstest für M1–M6.

## M8 · Seitenauswahl scoren statt regexen

**Befund.** `selectPages()` in [crawl.js:300](crawl.js:300) nimmt pro Kategorie den
ersten Regex-Treffer aus der Sitemap. Real:
- **eps-si.de**: 5 gecrawlte Seiten, **alle fünf Blogartikel**. Kein Impressum, kein
  Kontakt, keine Leistungsseite. `wir-begruessen-unsere-neuen-azubis` matcht `wir-`
  → „über uns"; `transparente-angebotserstellung…` matcht `angebot` → „Leistungen".
  Daher auch „Keine Person im Impressum erkannt".
- **tm-solution.de**: 2 Seiten insgesamt.
- **brosa.net**: kein Impressum ausgewählt.

**Warum.** Alles Nachgelagerte hängt an diesen Seiten. Aktuell ist die Faktenbasis
oft dünner als das Deck suggeriert — und du merkst es erst, wenn ein Kunde nachfragt.

**Umsetzung.**
1. **Blog/News hart ausschließen** (vor jeder Kategorisierung):
   `/(blog|news|aktuelles|presse|magazin|events?|karriere\/stelle)/i`, Datumsmuster
   im Pfad (`/20\d\d\/\d\d\//`), Pfadtiefe > 3.
2. **Scoring statt First-Match:** pro Kandidat Punkte für Kategorie-Treffer im
   *letzten* Pfadsegment (nicht irgendwo), Bonus für kurze Pfade, Bonus für
   Verlinkung aus Navigation/Footer (in `collectInternalLinks()` mitschreiben, ob der
   Link in `nav`/`header`/`footer` steht), Malus für Blog-Indikatoren. Höchste
   Punktzahl pro Kategorie gewinnt.
3. **`MAX_EXTRA_PAGES` von 6 auf 12–14 erhöhen** ([crawl.js:19](crawl.js:19)) und
   Kategorie-Quoten gewichten (Leistungen bis 4). Kosten steigen kaum — die
   Zeichenbudgets in [extract.js](extract.js) begrenzen den Prompt schon korrekt.
4. Ergebnis der Auswahl mit Score und Kategorie in `pages.json` protokollieren.

**Fertig, wenn.** Für alle 12 Bestandsdomains enthält die Auswahl Homepage +
Über-uns + mindestens eine echte Leistungsseite + Kontakt + Impressum, und kein
Blogartikel besetzt eine Kategorie.

## M9 · Pflichtseiten-Beschaffung

**Befund.** Bei **allen 12** Firmen fehlen USt-IdNr., Handelsregisternummer und
Registergericht — der QA-Report wiederholt das brav als Warnung. Das ist kein
Zufall, sondern die Folge von M8: Das Impressum wird oft nicht gecrawlt.

**Warum.** Briefbogen und Rechnungsvorlage ohne Rechtsangaben sind als
Geschäftsdokument wertlos. Und es ist die Angabe, die am leichtesten zu holen ist.

**Umsetzung.** Unabhängig von der Sitemap: nach dem Homepage-Load Footer-Links
gezielt nach `/impressum|imprint|rechtliches|legal/i` durchsuchen; wenn nichts
gefunden, die üblichen Pfade direkt probieren (`/impressum`, `/impressum/`,
`/imprint`, `/de/impressum`, `/rechtliches`) per `context.request.head()`. Erste
Antwort mit Status 200 wird gecrawlt — **zusätzlich** zur Kategorie-Quote, nicht
statt einer anderen Seite. Gleiches Muster für `/kontakt`.

**Fertig, wenn.** Bei den Domains, die ein Impressum haben (alle deutschen), stehen
Rechtsangaben im Profil; die Warnung erscheint nur noch bei echtem Fehlen.

## M10 · Fonts real einbinden

**Befund.** [render.js:63](render.js:63) bindet ausschließlich
`fonts.googleapis.com`-Stylesheets ein. Die meisten Mittelstandsseiten hosten WOFF2
selbst, `typografie.font_quellen` enthält dann `@font-face …`-Strings, die niemand
auflöst. Alle Motive rendern in Helvetica/Arial über den `fallback_stack`.

**Warum.** Nach dem Logo ist die falsche Schrift der sichtbarste CI-Bruch — bei
einem Produkt, das „im Kunden-Branding erstellt" verspricht.

**Umsetzung.**
1. In `crawl.js` beim Einsammeln der `@font-face`-Regeln die `src`-URLs absolut
   auflösen und die WOFF2/WOFF-Dateien nach `assets/fonts/` herunterladen
   (`assets.fonts` existiert im Schema und ist bis heute leer).
2. In `render.js`/`deck.js` die lokalen Dateien als Data-URI-`@font-face` in das
   Render-HTML einbetten — **nur** für das eigene Rendering, keine Weitergabe der
   Fontdateien in `landing/` oder ZIP. Damit bleibt die Lizenzfrage sauber
   (Rendering = Nutzung wie im Browser, keine Distribution).
3. Fallback-Kette, wenn kein Download möglich: statisches Mapping der ~50 häufigsten
   Mittelstands-Fonts auf den nächstliegenden Google-Font
   (`Helvetica Neue → Inter`, `Frutiger → Open Sans`, `Univers → Roboto` …) in
   `lib/fonts.js`. Im QA-Report vermerken, welcher Weg gegriffen hat.

**Fertig, wenn.** Für mindestens 8 der 12 Bestandsordner rendert die Headline in der
extrahierten oder einer gemappten Schrift; `assets.fonts` ist gefüllt; keine
Fontdatei liegt in `landing/` oder im ZIP.

## M11 · Golden-File-Tests auf Basis des Offline-Modus

**Befund.** Kein `node:test`, kein Snapshot, keine Fixture — bei 8 LLM-Calls, 6 Stufen
und ~4.000 Zeilen Renderlogik. Der `--offline`-Modus in
[generate.js:409](generate.js:409) liefert die halbe Lösung und wird nicht genutzt.

**Warum.** Nach M1–M10 hast du zehn Änderungen an genau den Stellen gemacht, an
denen es vorher still gebrochen ist. Ohne Tests brichst du sie beim nächsten Feature
erneut.

**Umsetzung.** `node --test` (keine neue Dependency):
- **Unit, reine Logik:** `lib/layout.js` (Layoutvergabe: Vielfalt, kein Bild
  doppelt, Poolgröße 0/1/5/12), `lib/seo-audit.js` (`auditPage` gegen 3
  HTML-Fixtures), `lib/dates.js` (`nextMonday` über Jahres-/Wochengrenze, `isoWeek`),
  `lib/text.js` (`stripLegalSuffix`, `slugify` mit Umlauten), neu `resolveLogo()`
  (M1) und `imagePool()` (M2) mit den echten Bestandsdaten als Fixture.
- **Integration:** ein eingefrorener `output/__fixture__/`-Ordner (ein kleiner
  Crawl), `--offline` durchlaufen lassen, `marketing-package.json` gegen einen
  Snapshot diffen (`meta.created_at` und Datumsfelder maskieren).
- **Schema:** jedes Teilschema aus `subSchema()` gegen eine Beispielinstanz
  validieren — fängt M22-Brüche.

**Fertig, wenn.** `npm test` läuft in < 30 s ohne API-Key und schlägt fehl, wenn man
M4 (Grid-Order) oder M1 (Logo-Auswahl) zurückdreht.

## M12 · Visitenkarte und Flyer-Footer nachziehen

**Befund.** Visitenkarten-Vorderseite (`elmar-schupp-front.png`): kein Logo, ~55 %
leere Fläche oben, Name in Grau statt Markenfarbe. Flyer-Footer wird am A4-Rand
geschnitten.

**Warum.** Print-Stücke sind das, was im Termin auf dem Tisch liegt. „Entwurf"
entschuldigt keine unfertige Gestaltung.

**Umsetzung.** In [render.js](render.js): `businessCardFrontHtml()` bekommt das
aufgelöste Hell-Logo aus M1 oben links, Name in `theme.text`, Funktion in
`theme.primary`, Weißraum auf ein bewusstes Verhältnis bringen (Logo oben, Name
optisch auf 2/3-Höhe). Flyer: Footer-Block mit dem A4-Overflow-Check aus M6
absichern; Adresse mit `text-wrap: balance` und garantiertem Bodenabstand.

**Fertig, wenn.** Vorder- und Rückseite tragen das Logo, kein Print-PDF schneidet
Inhalt ab.

## M13 · Retry mit Fehler-Feedback

**Befund.** `validatedCall()` in [generate.js:130](generate.js:130) wiederholt bei
Validierungsfehler **denselben Prompt** — ohne dem Modell die AJV-Fehler zu zeigen.

**Warum.** Voller Preis, halbe Wirkung. Ein Repair-Turn mit den konkreten Fehlern
trifft fast immer.

**Umsetzung.** Bei Fehlschlag den zweiten Versuch als Repair-Call: ursprüngliche
Antwort + `error.validationErrors` als kompakte Liste anhängen, Anweisung „korrigiere
genau diese Punkte, ändere nichts anderes". Bleibt bei einem Wiederholungsversuch,
danach harter Abbruch wie bisher.

**Fertig, wenn.** Bei künstlich verletztem `minItems` (z. B. 2 statt 3 USPs) liefert
der zweite Versuch reproduzierbar ein valides Ergebnis.

## M14 · Extraktion parallelisieren

**Befund.** [extract.js:285](extract.js:285) führt Visual, Firma, Produkte, Verbal
sequenziell aus, obwohl alle vier unabhängig sind. `generate.js` macht es bei Call
B/C/D korrekt (`Promise.all`, [generate.js:877](generate.js:877)).

**Warum.** Extraktion ist die langsamste Stufe. Halbierte Wartezeit heißt: mehr
Leadmagnete pro Abend.

**Umsetzung.** `Promise.all` über die vier Calls. Fehlerbehandlung: `allSettled` +
Sammelfehler, damit du bei einem Ausfall weißt, welcher Call betroffen war, und die
anderen drei Ergebnisse trotzdem auf Platte liegen (Wiederaufnahme ohne Neu-Crawl).

**Fertig, wenn.** `npm run extract` braucht ungefähr die Dauer des langsamsten
Einzel-Calls.

## M15 · Prompt Caching

**Befund.** `compactProfile()` ([generate.js:91](generate.js:91)) wird in vier
Generate-Calls identisch mitgeschickt, dazu `marketing_input` und `strategie` in
drei. Kein `cache_control` gesetzt.

**Warum.** 30–40 % der Input-Kosten sind reine Wiederholung. Bei Volumen ist das der
Unterschied zwischen Marge und Selbstkosten.

**Umsetzung.** Den gemeinsamen Kontext (CI-Profil, Marketing-Input, Strategie) als
eigenen Content-Block mit `cache_control: { type: "ephemeral" }` an den Anfang der
Nachricht stellen; die callspezifische Anweisung dahinter. In `lib/llm.js`
`structuredCall()` um einen `cachedPrefix`-Parameter erweitern, damit alle Aufrufer
davon profitieren. Zusätzlich prüfen: `SYSTEM_BASE` ist in allen vier Calls
identisch — auch cachefähig.

**Fertig, wenn.** Das Run-Manifest (M16) weist `cache_read_input_tokens` > 0 für die
Calls B–D aus.

---

# Teil C — P2: Vom Leadmagnet zum Produkt

Hier liegt die eigentliche Geschäftslücke. Was gebaut ist, ist ein exzellenter
**Pitch-Generator**. Was verkauft wird, ist **laufende Content-Produktion**:

| Versprechen (IM_PRICING, [deck-slides.js:660](deck-slides.js:660)) | Realität im Code |
|---|---|
| „Alle digitalen Assets — laufend neu erstellt" | Einmal 9 Posts, kein Wiederholungslauf, kein Themengedächtnis |
| „Menschliche Freigabe für jeden Beitrag" | Kein Review-UI, nur `status: "needs_review"` im JSON |
| Monatliche Zusammenarbeit | Kein Brief-Intake, kein Feedback-Loop, keine Revision |
| „Kennzahlen monatlich gemeinsam prüfen" (Deck) | Keine Analytics, kein Publishing, keine Daten |

## M16 · Run-Manifest: Kosten, Tokens, Dauer

**Warum.** Du kannst deinen Preis heute nicht gegen deine Stückkosten rechnen. Ohne
diese Zahl ist „deutlich günstiger als eine Agentur" eine Hoffnung.

**Umsetzung.** `structuredCall()` gibt `usage` mit zurück; pro Lauf
`run-manifest.json` schreiben: Modell, Call-Label, Input-/Output-/Cache-Tokens,
Kosten (statische Preistabelle in `lib/llm.js`), Dauer je Stufe, Playwright-Zeit,
Anzahl gerenderter Assets, QA-Ergebnis. Am Ende von `leadmagnet.js` eine
Zusammenfassung auf die Konsole.

**Fertig, wenn.** Nach einem Lauf steht „Kosten: X,XX € · Dauer: Y min" im Log und
im Manifest.

## M17 · Persistenz in Postgres

**Warum.** Dateien in `output/` funktionieren für 5 Kunden. Für 50 laufende Kunden
mit monatlichen Läufen, Freigabestatus und Historie nicht. Du hast Postgres-Zugang
im Setup — nutze ihn.

**Umsetzung.** Schlanke Tabellen: `customers` (Slug, Domain, CI-Profil-JSONB,
Status), `runs` (Kunde, Typ `leadmagnet|monthly`, Zeitpunkt, Kosten, QA-Status,
Modellversion), `assets` (Run, Typ, Pfad, Prüfstatus, Freigabe), `content_items`
(Post/Artikel, Plattform, Text, Thema, Status, Publikationsdatum), `topics`
(Themengedächtnis, s. M18). Dateien bleiben auf Platte, die DB hält Metadaten und
Zustand. Stufen idempotent machen: pro Stufe Input-Hash speichern, bei
unverändertem Hash überspringen — heute rechnet `derive` das SEO-Audit bei jedem
Aufruf neu.

**Fertig, wenn.** Ein zweiter Lauf über denselben Kunden rechnet nur die Stufen neu,
deren Input sich geändert hat; Freigabestatus überlebt einen Neu-Lauf.

## M18 · Wiederkehrender Content-Lauf

**Warum.** Das ist die technische Voraussetzung dafür, 990 €/Monat berechnen zu
dürfen. Ohne sie verkaufst du etwas, das das System nicht kann.

**Umsetzung.** Neuer Modus `monthly`: liest CI-Profil + Strategie + **Themenhistorie**
aus der DB, generiert die nächsten n Posts unter der Regel „keine Wiederholung
bereits verwendeter Themen, Pillar-Verteilung über das Quartal ausgleichen",
aktualisiert das SEO-Audit (Website ändert sich) und rendert nur die neuen Assets.
Kein Deck, keine Landingpage — die entstehen einmal im Leadmagnet.
Zeitsteuerung über einen Cron/Scheduler; die Playwright-Renderstufe bleibt
unverändert.

**Fertig, wenn.** Zwei aufeinanderfolgende Monatsläufe für denselben Kunden erzeugen
inhaltlich disjunkte Posts mit ausgewogener Pillar-Verteilung.

## M19 · Freigabe-/Review-Oberfläche

**Warum.** „Menschliche Freigabe für jeden Beitrag" ist im Pricing zugesagt. Aktuell
existiert dafür kein Werkzeug — nur ein Feld im JSON.

**Umsetzung.** Die Landingpage aus [landing.js](landing.js) ist bereits 80 % davon:
gleiche Struktur, aber mit Zustand — pro Post Freigabe / Ablehnung mit Kommentar,
„neu generieren" als Trigger für einen gezielten Einzel-Call. Kleinster Weg: die
statische Seite um ein winziges Backend (ein Endpoint, DB aus M17) erweitern statt
ein neues Frontend zu bauen. Freigegebene Posts wandern in eine Publikations-Queue.

**Fertig, wenn.** Ein Kunde kann ohne E-Mail-Pingpong 9 Posts freigeben oder
ablehnen, und ein abgelehnter Post lässt sich einzeln neu erzeugen.

## M20 · Angebot erweitern, wo Agenturen Geld verdienen

**Warum.** Klassische Contentagenturen verkaufen 2026 überwiegend **SEO-Artikel,
Newsletter und Video/Reels**. Du produzierst Bild-Posts und ein SEO-*Audit* — nicht
den SEO-*Content*, der das margenstärkste Agenturprodukt ist. Genau hier ist deine
Textqualität schon jetzt stark.

**Umsetzung**, nach Aufwand-Nutzen sortiert:
1. **SEO-Artikel (1–2/Monat):** Themen liefert `lib/seo-audit.js` bereits (fehlende
   FAQ-Formate, dünne Leistungsseiten); Struktur H2/H3 + FAQPage-JSON-LD als
   Copy-&-Paste-Block — deckt genau die GEO-Empfehlung ab, die du im Deck gibst.
2. **Newsletter-Ausgabe** aus dem Contentplan zweitverwerten (reine Textstufe,
   niedrigster Aufwand).
3. **Reel-/Short-Skripte** (Hook, 3 Beats, CTA, Shotlist) — Text, kein Video. Öffnet
   das Gespräch über Video, ohne Produktion zu versprechen.
4. **Publishing** (LinkedIn/Meta API) erst, wenn M19 steht — sonst veröffentlichst
   du ohne Freigabekette.

**Fertig, wenn.** Der Monatslauf liefert zusätzlich einen Artikelentwurf mit
FAQ-Schema und eine Newsletter-Ausgabe.

---

# Teil D — P3: Struktur, Hygiene, Governance

## M21 · Monolithen auflösen, Design-Tokens einführen

**Befund.** [generate.js](generate.js) 952 Zeilen (Prompts + Schema-Chirurgie +
deterministische Builder + QA in einer Datei). [deck-slides.js](deck-slides.js) 793
Zeilen Inline-`style`-Strings pro Folie. `IM` und `paletteFor()` sind faktisch schon
Design-Tokens, werden aber nicht als solche genutzt.

**Warum.** Eine Brand-Änderung heißt heute: 60 Stellen anfassen. Das bremst jede
weitere Maßnahme in diesem Paket.

**Umsetzung.** `generate.js` aufteilen in `prompts/` (die vier Systemprompts),
`builders/` (Cards, Flyer, Stationery, SEO), `qa/` (Checks + Warnungen), Orchestrator
bleibt schlank. Für die Decks: CSS-Custom-Properties-Block einmal in `deckHelmet()`
definieren (`--fx`, `--fm`, Farben existieren teils schon) und die Inline-Styles auf
Klassen umstellen. Nicht als Big-Bang — folienweise beim nächsten Anlass.

## M22 · Schema-Chirurgie ersetzen

**Befund.** `subSchema()`, `omitVisualKeys()` und
`delete schema.properties.flyer.properties[key]` ([generate.js:58–82](generate.js:58))
mutieren geladene Schemas; `$defs` werden per
`JSON.stringify(properties).includes("#/$defs/")` erkannt. Jede Umbenennung im
Schema bricht das **lautlos**.

**Warum.** Stille Brüche in der Schicht, die deine Faktendisziplin garantiert, sind
die gefährlichste Fehlerklasse im System.

**Umsetzung.** Per-Call-Schemas als First-Class-Objekte in `schemas/calls/*.json`
definieren, das Paketschema daraus komponieren (nicht umgekehrt). Test aus M11
prüft, dass jedes Call-Schema eine echte Teilmenge des Paketschemas bleibt.

## M23 · README, Repo-Hygiene, robots.txt, Rechtsrahmen

**Befund.** Die README beschreibt „2 Calls" in Stufe 5 (es sind 4) und kennt Deck,
Landingpage, Flyer, Print-Vorlagen und Pitch nicht — die vier Artefakte, die deinen
Pitch tragen. `.claude/worktrees/` enthält zwei komplette Projektkopien inklusive
`output/`. Der Crawler ignoriert `robots.txt`.

**Warum.** Die README ist die Betriebsanleitung deines eigenen Produkts. Und der
Rechtsrahmen ist eine Entscheidung, die man bewusst trifft, nicht versehentlich.

**Umsetzung.**
1. README auf den Ist-Stand bringen: 4 Extract-Calls, 4 Generate-Calls, Stufe 6 mit
   Social/Karten/Flyer/Print/Deck/Landing, aktuelle Ablagestruktur.
2. Worktree-Kopien aufräumen, `.DS_Store` global ignorieren.
3. `robots.txt` vor dem Crawl lesen und respektieren (Crawl-Delay, Disallow); bei
   Disallow abbrechen mit klarer Meldung. Kostet fast nichts und nimmt die Diskussion
   aus dem Verkaufsgespräch.
4. **Rechtsrahmen einmal klären** (das ist eine Aufgabe für dich, nicht für Code):
   unaufgeforderte B2B-Ansprache berührt § 7 UWG, die Verarbeitung von
   Impressumsdaten (Namen auf Visitenkarten) Art. 6 DSGVO. Kein Grund, es nicht zu
   tun — ein Grund, die Ansprache-Form und einen Löschprozess für nicht
   interessierte Kontakte vorher festzulegen. Konsequenz für den Code: Endpoint bzw.
   Skript, das alle Daten einer Domain löscht.

---

# Umsetzungsreihenfolge

**Sprint 1 (2 Tage) — Auslieferung wieder vertretbar**
M4 → M1 → M2 → M5 → M12. Danach einmal alle 12 Bestandsordner neu rendern
(`npm run render`, kein Crawl, keine API-Kosten) und visuell abnehmen.

**Sprint 2 (3 Tage) — Faktenbasis und Textintegrität**
M8 → M9 → M6 → M13 → M14. Danach 3 Firmen komplett neu durchlaufen und die
QA-Warnungen mit dem alten Stand vergleichen.

**Sprint 3 (3–4 Tage) — die Schleife, die den Prüfer ersetzt**
M7 → M11 → M3 → M10. M11 vor M3/M10 ziehen, wenn du parallel arbeitest — die Tests
sichern die anderen ab.

**Sprint 4 (laufend) — Produkt**
M16 → M15 → M17 → M18 → M19 → M20. Ab M17 wird es ein Produkt statt eines Skripts.

**Nebenher, bei Gelegenheit:** M21, M22, M23.

## Definition of Done für das Gesamtpaket

1. Ein Lauf `npm start -- https://firma.de` erzeugt Assets, die **ohne manuelle
   Nachkontrolle** versandfähig sind — belegt durch eine grüne visuelle QA (M7), die
   die heute bekannten Fehler nachweislich finden würde.
2. `npm test` läuft ohne API-Key und schützt M1–M10 gegen Regression.
3. Das Run-Manifest weist Kosten und Dauer pro Lauf aus — du kennst deine Stückkosten.
4. Ein Monatslauf liefert neuen, nicht wiederholten Content mit Freigabepfad — das
   Pricing-Versprechen ist gedeckt.

**Ein Satz zur Priorisierung:** Der Kunde sieht nicht deine Geschwindigkeit, er sieht
das Logo, die Schrift und ob das Bild passt. Zehn fehlerfreie Assets schlagen dreißig
mit einem Pfeil-Icon als Logo — deshalb stehen M1–M7 vor allem anderen.
