const starts = (bytes: Uint8Array, ...prefix: number[]) =>
  prefix.every((byte, index) => bytes[index] === byte);
const ascii = (bytes: Uint8Array, from: number, text: string) =>
  [...text].every((char, index) => bytes[from + index] === char.charCodeAt(0));

/**
 * A file's type, read from its bytes, never from what it declares: an HTML page named `logo.png`, or
 * an SVG sent as a board's image, is refused by what it is (the plan's threats).
 */
export function sniffType(bytes: Uint8Array): string | null {
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(bytes, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a")) return "image/gif";
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) return "image/webp";
  if (ascii(bytes, 0, "wOF2")) return "font/woff2";
  if (ascii(bytes, 0, "glTF")) return "model/gltf-binary";
  // An SVG is text whose first element is `<svg`, after a prolog, comments and a doctype.
  const head = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.subarray(0, 2048))
    .replace(/^﻿/, "")
    .replace(/^\s*(<\?xml[^>]*\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*/i, "");
  if (/^<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
}

/** Whether a JPEG's EXIF turns it by a quarter, which swaps its sides as a browser shows it. */
function turned(bytes: Uint8Array, at: number, view: DataView): boolean {
  if (!ascii(bytes, at, "Exif")) return false;
  const tiff = at + 6;
  const little = ascii(bytes, tiff, "II");
  const entries = tiff + view.getUint32(tiff + 4, little);
  for (let index = 0; index < view.getUint16(entries, little); index++) {
    const entry = entries + 2 + index * 12;
    if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little) >= 5;
  }
  return false;
}

/** The frame a JPEG declares, past its other segments. */
function jpegSize(bytes: Uint8Array, view: DataView): { w: number; h: number } {
  let swapped = false;
  for (let at = 2; ; at += 2 + view.getUint16(at + 2)) {
    const marker = view.getUint8(at + 1);
    if (marker === 0xe1) swapped ||= turned(bytes, at + 4, view);
    // A frame's header, but the tables that share its range.
    if (marker < 0xc0 || marker > 0xcf || [0xc4, 0xc8, 0xcc].includes(marker)) continue;
    const [h, w] = [view.getUint16(at + 5), view.getUint16(at + 7)];
    return swapped ? { w: h, h: w } : { w, h };
  }
}

function webpSize(bytes: Uint8Array, view: DataView): { w: number; h: number } {
  if (ascii(bytes, 12, "VP8X"))
    return {
      w: (view.getUint32(24, true) & 0xffffff) + 1,
      h: (view.getUint32(26, true) >>> 8) + 1,
    };
  if (ascii(bytes, 12, "VP8L")) {
    const sides = view.getUint32(21, true);
    return { w: (sides & 0x3fff) + 1, h: ((sides >>> 14) & 0x3fff) + 1 };
  }
  return { w: view.getUint16(26, true) & 0x3fff, h: view.getUint16(28, true) & 0x3fff };
}

/** An image's own size, read from its header as a browser shows it; `null` for one that says none. */
export function imageSize(bytes: Uint8Array): { w: number; h: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = () => {
    switch (sniffType(bytes)) {
      case "image/png":
        return { w: view.getUint32(16), h: view.getUint32(20) };
      case "image/gif":
        return { w: view.getUint16(6, true), h: view.getUint16(8, true) };
      case "image/jpeg":
        return jpegSize(bytes, view);
      case "image/webp":
        return webpSize(bytes, view);
      default:
        return null;
    }
  };
  try {
    const size = read();
    return size && size.w > 0 && size.h > 0 ? size : null;
  } catch (error) {
    // Cut short: a read past its end.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** QuickTime's own brand, and the atoms an older QuickTime file opens on with no `ftyp`. */
const QUICKTIME_ATOMS = ["moov", "mdat", "wide", "free", "skip"];

/**
 * A video's type, read from its first bytes: an ISO media file by its `ftyp` box (QuickTime by its
 * brand), a WebM by its EBML header naming the `webm` document type.
 */
export function sniffVideo(bytes: Uint8Array): string | null {
  if (ascii(bytes, 4, "ftyp")) return ascii(bytes, 8, "qt  ") ? "video/quicktime" : "video/mp4";
  if (QUICKTIME_ATOMS.some((atom) => ascii(bytes, 4, atom))) return "video/quicktime";
  if (starts(bytes, 0x1a, 0x45, 0xdf, 0xa3)) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 64));
    return head.includes("webm") ? "video/webm" : null;
  }
  return null;
}
