/**
 * lib/image-size.js — Bildmaße aus der Datei, ohne Dependency.
 *
 * Gebraucht für Logos: das Live-DOM liefert bei SVG ohne width/height-Attribut
 * pauschal Chromiums Ersatzgröße 150x150 (CSS-Default für Ersatzelemente ohne
 * intrinsische Maße). Eine 195x34-Wortmarke sähe damit quadratisch aus und
 * entginge der Wortmarken-Heuristik in lib/logo.js. Aus der Datei gelesen
 * stimmen die Maße.
 *
 * Für Rastergrafiken reicht der Header — kein Decoder, kein sharp.
 */

import fs from "node:fs";

/** SVG: width/height-Attribut, sonst viewBox. Einheiten (px, pt) werden verworfen. */
export function svgMasse(text) {
  const attr = (name) => {
    const m = text.match(new RegExp(`<svg[^>]*\\s${name}\\s*=\\s*["']([^"']+)["']`, "i"));
    if (!m) return null;
    const num = parseFloat(m[1]);
    return Number.isFinite(num) && !m[1].includes("%") ? num : null;
  };
  const w = attr("width");
  const h = attr("height");
  if (w && h) return { breite: Math.round(w), hoehe: Math.round(h) };

  const vb = text.match(/<svg[^>]*\sviewBox\s*=\s*["']\s*([-\d.eE]+)[,\s]+([-\d.eE]+)[,\s]+([-\d.eE]+)[,\s]+([-\d.eE]+)/i);
  if (vb) {
    const bw = parseFloat(vb[3]);
    const bh = parseFloat(vb[4]);
    if (bw > 0 && bh > 0) return { breite: Math.round(bw), hoehe: Math.round(bh) };
  }
  return { breite: null, hoehe: null };
}

/** PNG/GIF/WEBP/JPEG aus dem Datei-Header. */
export function rasterMasse(buf) {
  // PNG: IHDR ab Byte 16
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { breite: buf.readUInt32BE(16), hoehe: buf.readUInt32BE(20) };
  }
  // GIF: Logical Screen Descriptor, little endian
  if (buf.length > 10 && buf.toString("ascii", 0, 3) === "GIF") {
    return { breite: buf.readUInt16LE(6), hoehe: buf.readUInt16LE(8) };
  }
  // WEBP: VP8X / VP8 (lossy) / VP8L (lossless)
  if (buf.length > 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const typ = buf.toString("ascii", 12, 16);
    if (typ === "VP8X") return { breite: (buf.readUIntLE(24, 3) & 0xffffff) + 1, hoehe: (buf.readUIntLE(27, 3) & 0xffffff) + 1 };
    if (typ === "VP8 ") return { breite: buf.readUInt16LE(26) & 0x3fff, hoehe: buf.readUInt16LE(28) & 0x3fff };
    if (typ === "VP8L") {
      const b = buf.readUInt32LE(21);
      return { breite: (b & 0x3fff) + 1, hoehe: ((b >> 14) & 0x3fff) + 1 };
    }
  }
  // JPEG: ersten SOFn-Marker suchen
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) { off++; continue; }
      const marker = buf[off + 1];
      const len = buf.readUInt16BE(off + 2);
      // SOF0..SOF15, ohne DHT (c4), DAC (c8) und DNL (cc)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { hoehe: buf.readUInt16BE(off + 5), breite: buf.readUInt16BE(off + 7) };
      }
      off += 2 + len;
    }
  }
  return { breite: null, hoehe: null };
}

/** Maße einer lokalen Datei; { breite: null, hoehe: null }, wenn unlesbar. */
export function masseAusDatei(file) {
  try {
    if (file.toLowerCase().endsWith(".svg")) return svgMasse(fs.readFileSync(file, "utf8"));
    return rasterMasse(fs.readFileSync(file));
  } catch {
    return { breite: null, hoehe: null };
  }
}
