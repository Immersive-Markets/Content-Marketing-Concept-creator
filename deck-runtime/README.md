# deck-runtime

Eingefrorene Kopien der Claude-Design-Deck-Runtime (`deck-stage.js`, `support.js`)
aus `../Präsentations Template/`. Werden von deck.js pro Kunde in
`output/<slug>/rendered/deck/` mitkopiert, damit das interaktive Deck
eigenständig läuft.

Der Template-Ordner ist Referenz und wird von der Pipeline nie angefasst —
wenn dort eine neuere Runtime landet, muss sie bewusst hierher re-kopiert
werden. Hinweis: `support.js` lädt React/Babel von unpkg; das interaktive
Deck braucht daher Netz. Der PDF-Export nutzt die Runtime bewusst NICHT.
