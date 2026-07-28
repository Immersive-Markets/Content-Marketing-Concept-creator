/**
 * lib/quality-gate.js — semantische Qualitätsprüfung des CI-Profils.
 *
 * Die AJV-Validierung prüft nur die Struktur. Sie kann nicht unterscheiden
 * zwischen "Extraktion war erfolgreich" und "Extraktion hat nichts gefunden,
 * aber sauber null geliefert". Genau das ist beim Dahlinger-Lauf passiert:
 * strukturell einwandfreie Nullwerte, inhaltlich ein leeres Profil.
 *
 * Diese Prüfung läuft VOR der Generierung und bricht mit einer Diagnose ab,
 * die sagt, welche Stufe nachgebessert werden muss — statt einen leeren
 * Leadmagneten zu produzieren oder an einem Typfehler zu scheitern.
 */

const MIN_CONFIDENCE = { firma: 0.4, farben: 0.3, produkte: 0.3, tone_of_voice: 0.3 };

/** @returns {{ok: boolean, blocker: string[], warnungen: string[]}} */
export function checkProfileQuality(profile) {
  const blocker = [];
  const warnungen = [];
  const firma = profile.firma || {};
  const conf = profile.meta?.extraktions_confidence || {};

  if (!firma.name) blocker.push("firma.name fehlt — ohne Firmenname ist kein Leadmagnet möglich.");
  if (!firma.kurzbeschreibung) blocker.push("firma.kurzbeschreibung fehlt.");
  if (!(firma.belege || []).length) {
    blocker.push("firma.belege ist leer — es wurde kein einziger belegter Fakt gefunden.");
  }

  for (const [key, min] of Object.entries(MIN_CONFIDENCE)) {
    const value = conf[key];
    if (value === null || value === undefined) continue;
    if (value < min) {
      const msg = `Confidence ${key} = ${value} (Mindestwert ${min}).`;
      (key === "firma" ? blocker : warnungen).push(msg);
    }
  }

  const seiten = profile.meta?.gecrawlte_seiten || [];
  if (seiten.length <= 1) {
    blocker.push(
      `Nur ${seiten.length} Seite(n) gecrawlt — Impressum/Über-uns fehlen, ` +
      "daher gibt es keine Firmendaten zu extrahieren."
    );
  }
  if (!(profile.produkte || []).length) warnungen.push("Keine Produkte/Leistungen extrahiert.");
  if (!(firma.personen || []).length) warnungen.push("Keine Personen extrahiert.");

  return { ok: blocker.length === 0, blocker, warnungen };
}

/** Formatiert das Ergebnis als handlungsleitende Konsolenmeldung. */
export function formatQualityReport({ blocker, warnungen }) {
  const lines = [];
  for (const b of blocker) lines.push(`  ✗ ${b}`);
  for (const w of warnungen) lines.push(`  ⚠ ${w}`);
  if (blocker.length) {
    lines.push("");
    lines.push("  Nächste Schritte:");
    lines.push("    1. output/<slug>/pages.json prüfen: sind Impressum/Über-uns dabei,");
    lines.push("       und enthält der Text echten Seiteninhalt (kein Cookie-Banner)?");
    lines.push("    2. Falls nein → Crawl wiederholen (node crawl.js <url>).");
    lines.push("    3. Falls ja → Extraktion wiederholen (node extract.js output/<slug>).");
  }
  return lines.join("\n");
}
