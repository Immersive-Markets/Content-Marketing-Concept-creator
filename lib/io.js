/** lib/io.js — kleine Datei-Helfer für die Pipeline. */

import fs from "node:fs";
import path from "node:path";

export function readJson(file, fallback) {
  if (fallback !== undefined && !fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
  return file;
}

export function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Leert ein Verzeichnis mit generierten Assets. Nötig, wo sich die Dateinamen
 * zwischen Läufen ändern können (z.B. Visitenkarten pro Person): sonst bleiben
 * Assets früherer Läufe im Ausgabeordner liegen und landen in der Auslieferung.
 */
export function emptyDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export const asArray = (value) => (Array.isArray(value) ? value : []);
