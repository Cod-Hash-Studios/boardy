/**
 * Reads a client's image from its bytes alone, since a declared type is only a claim.
 * The type comes from the magic number and the size from the header, as displayed.
 * Every metadata segment is dropped without re-encoding a pixel, because EXIF and XMP
 * hold where a photo was taken. Only a JPEG's orientation is kept.
 *
 * Every segment length is checked against what remains, so a truncated or malformed
 * file is no image. Nothing here throws on bytes.
 */

export type ImageType = "image/jpeg" | "image/png" | "image/webp";

/** In pixels. */
export const MAX_IMAGE_SIDE = 8192;

export interface ReadImage {
  mediaType: ImageType;
  width: number;
  height: number;
  /** Stripped of metadata. */
  bytes: Uint8Array;
}

const within = (side: number) => Number.isInteger(side) && side >= 1 && side <= MAX_IMAGE_SIDE;

/** Stripped, or `null` for anything that is not a supported image. */
export function readImage(bytes: Uint8Array): ReadImage | null {
  const read = readJpeg(bytes) ?? readPng(bytes) ?? readWebp(bytes);
  return read && within(read.width) && within(read.height) ? read : null;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const u16be = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32be = (b: Uint8Array, at: number) =>
  (((b[at] ?? 0) << 24) >>> 0) +
  (((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0));
const u16le = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number) => u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const u32le = (b: Uint8Array, at: number) => u24le(b, at) + (b[at + 3] ?? 0) * 0x1000000;
const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

// JPEG (ITU T.81): segments of a marker and a big-endian length that counts
// itself, then the entropy-coded data of a scan up to the next marker.

/** Start-of-frame markers: the segment holds the height then the width. */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const startsWith = (b: Uint8Array, at: number, text: string) =>
  [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/**
 * A keep-list, so a segment no list foresaw goes too. Kept: APP0 (JFIF), APP2 when an
 * ICC profile, APP14 when Adobe's (a CMYK JPEG decodes by it). The Exif Orientation is
 * written back in its own segment (`orientationSegment()`).
 */
const dropsJpegSegment = (marker: number) =>
  marker === 0xe1 || (marker >= 0xe3 && marker <= 0xef && marker !== 0xee) || marker === 0xfe;
const keepsJpegSegment = (marker: number, b: Uint8Array, at: number) =>
  !dropsJpegSegment(marker) &&
  (marker !== 0xe2 || startsWith(b, at + 4, "ICC_PROFILE\0")) &&
  (marker !== 0xee || startsWith(b, at + 4, "Adobe"));

/** Exif's Orientation tag (TIFF 6.0, tag 274), a SHORT of 1 to 8. */
const ORIENTATION_TAG = 0x0112;
const TIFF_SHORT = 3;

/**
 * 2 to 8, or `null` when absent, upright, or the directory does not lie whole in its segment.
 * `at` is the segment's marker, `end` its end.
 */
function exifOrientation(b: Uint8Array, at: number, end: number): number | null {
  if (!startsWith(b, at + 4, "Exif\0\0")) return null;
  const tiff = at + 10;
  if (tiff + 8 > end) return null;
  const little = startsWith(b, tiff, "II");
  if (!little && !startsWith(b, tiff, "MM")) return null;
  const u16 = little ? u16le : u16be;
  const u32 = little ? u32le : u32be;
  if (u16(b, tiff + 2) !== 42) return null;
  const directory = tiff + u32(b, tiff + 4);
  if (directory + 2 > end) return null;
  const entries = u16(b, directory);
  if (directory + 2 + entries * 12 + 4 > end) return null;
  for (let entry = directory + 2; entry < directory + 2 + entries * 12; entry += 12) {
    if (u16(b, entry) !== ORIENTATION_TAG) continue;
    if (u16(b, entry + 2) !== TIFF_SHORT || u32(b, entry + 4) !== 1) return null;
    const orientation = u16(b, entry + 8);
    return orientation >= 2 && orientation <= 8 ? orientation : null;
  }
  return null;
}

/** Only what a decoder turns the pixels by. Never longer than the segment it was read from. */
const orientationSegment = (orientation: number) =>
  new Uint8Array([
    ...[0xff, 0xe1, 0, 34],
    ...[0x45, 0x78, 0x69, 0x66, 0, 0],
    // Big-endian TIFF, its one directory at 8.
    ...[0x4d, 0x4d, 0, 42, 0, 0, 0, 8],
    ...[0, 1],
    ...[ORIENTATION_TAG >> 8, ORIENTATION_TAG & 0xff, 0, TIFF_SHORT, 0, 0, 0, 1],
    ...[0, orientation, 0, 0],
    ...[0, 0, 0, 0],
  ]);

function readJpeg(b: Uint8Array): ReadImage | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const kept: Uint8Array[] = [b.subarray(0, 2)];
  let size: { width: number; height: number } | null = null;
  // The first Exif segment's, as a decoder reads it; `undefined` until one is met.
  let orientation: number | null | undefined;
  let at = 2;
  for (;;) {
    if (at + 1 >= b.length || b[at] !== 0xff) return null;
    // Any number of fill bytes may stand before a marker (ITU T.81, B.1.1.2): none is kept.
    while (b[at + 1] === 0xff) at++;
    if (at + 1 >= b.length) return null;
    const marker = b[at + 1] ?? 0;
    if (marker === 0xd9) {
      kept.push(b.subarray(at, at + 2));
      break;
    }
    // A marker with no length before the end of the image is no segment a frame holds.
    if (marker === 0xd8 || marker === 0x01 || (marker & 0xf8) === 0xd0) return null;
    if (at + 3 >= b.length) return null;
    const length = u16be(b, at + 2);
    const end = at + 2 + length;
    if (length < 2 || end > b.length) return null;
    if (SOF.has(marker)) {
      if (length < 8 || size) return null;
      size = { height: u16be(b, at + 5), width: u16be(b, at + 7) };
    }
    if (keepsJpegSegment(marker, b, at)) kept.push(b.subarray(at, end));
    // Without its orientation, a photo stored on its side would be shown on its side.
    else if (marker === 0xe1 && orientation === undefined && startsWith(b, at + 4, "Exif\0\0")) {
      orientation = exifOrientation(b, at, end);
      if (orientation) kept.push(orientationSegment(orientation));
    }
    at = end;
    if (marker === 0xda) {
      if (!size) return null;
      // The scan's data runs to the next marker: a byte stuffed (FF 00), a
      // restart (FF D0 to D7) and a fill (FF FF) are part of it.
      const start = at;
      while (at + 1 < b.length) {
        if (b[at] === 0xff) {
          const next = b[at + 1] ?? 0;
          if (next !== 0x00 && next !== 0xff && (next & 0xf8) !== 0xd0) break;
        }
        at++;
      }
      if (at + 1 >= b.length) return null;
      kept.push(b.subarray(start, at));
    }
  }
  if (!size) return null;
  // Orientations 5 to 8 turn it a quarter, so the sides swap (Exif 2.32, 4.6.4).
  const displayed =
    orientation && orientation >= 5 ? { width: size.height, height: size.width } : size;
  return { mediaType: "image/jpeg", ...displayed, bytes: concat(kept) };
}

// PNG (ISO/IEC 15948): a signature, then chunks of a big-endian length, a
// type, the data and a CRC, IHDR first and IEND last.

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A keep-list of the chunks an image needs (PNG third edition). `eXIf`, text, `tIME` and the rest go. */
const PNG_KEPT = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "cHRM",
  "gAMA",
  "iCCP",
  "sBIT",
  "sRGB",
  "cICP",
  "mDCV",
  "cLLI",
  "bKGD",
  "hIST",
  "pHYs",
  "sPLT",
  "acTL",
  "fcTL",
  "fdAT",
]);

function readPng(b: Uint8Array): ReadImage | null {
  if (!PNG_SIGNATURE.every((byte, i) => b[i] === byte)) return null;
  const kept: Uint8Array[] = [b.subarray(0, 8)];
  let size: { width: number; height: number } | null = null;
  let at = 8;
  for (;;) {
    if (at + 12 > b.length) return null;
    const length = u32be(b, at);
    const type = fourcc(b, at + 4);
    const end = at + 12 + length;
    if (length > 0x7fffffff || end > b.length) return null;
    if (size === null) {
      if (type !== "IHDR" || length !== 13) return null;
      size = { width: u32be(b, at + 8), height: u32be(b, at + 12) };
    }
    if (PNG_KEPT.has(type)) kept.push(b.subarray(at, end));
    at = end;
    if (type === "IEND") break;
  }
  return { mediaType: "image/png", ...size, bytes: concat(kept) };
}

// WebP (RFC 9649): RIFF chunks of a FourCC, a little-endian size and data padded to even.
// VP8X, when present, comes first and flags the EXIF and XMP chunks.

/** A keep-list (RFC 9649): `EXIF`, `XMP ` and unknown chunks go. */
const WEBP_KEPT = new Set(["VP8 ", "VP8L", "ALPH", "ANIM", "ANMF", "ICCP"]);

const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

function frameSize(type: string, b: Uint8Array, data: number, length: number) {
  if (type === "VP8 ") {
    if (length < 10 || b[data + 3] !== 0x9d || b[data + 4] !== 0x01 || b[data + 5] !== 0x2a)
      return null;
    return { width: u16le(b, data + 6) & 0x3fff, height: u16le(b, data + 8) & 0x3fff };
  }
  if (length < 5 || b[data] !== 0x2f) return null;
  const bits = u32le(b, data + 1);
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

function readWebp(b: Uint8Array): ReadImage | null {
  if (fourcc(b, 0) !== "RIFF" || fourcc(b, 8) !== "WEBP" || b.length < 20) return null;
  const end = 8 + u32le(b, 4);
  if (end > b.length || end % 2 !== 0) return null;
  const kept: Uint8Array[] = [];
  let canvas: { width: number; height: number } | null = null;
  let frame: { width: number; height: number } | null = null;
  let animated = false;
  let at = 12;
  while (at < end) {
    if (at + 8 > end) return null;
    const type = fourcc(b, at);
    const length = u32le(b, at + 4);
    const next = at + 8 + length + (length % 2);
    if (next > end) return null;
    if (at === 12 && type === "VP8X") {
      if (length < 10) return null;
      animated = ((b[at + 8] ?? 0) & 0x02) !== 0;
      canvas = { width: u24le(b, at + 12) + 1, height: u24le(b, at + 15) + 1 };
      const chunk = b.slice(at, next);
      chunk[8] = (chunk[8] ?? 0) & ~(VP8X_EXIF | VP8X_XMP);
      kept.push(chunk);
    } else if (type === "VP8X") {
      return null;
    } else if (WEBP_KEPT.has(type)) {
      if ((type === "VP8 " || type === "VP8L") && !frame) {
        frame = frameSize(type, b, at + 8, length);
        if (!frame) return null;
      }
      kept.push(b.subarray(at, next));
    }
    at = next;
  }
  // A still image is its one frame, and its canvas, if any, must match it.
  if (!animated && !frame) return null;
  if (
    canvas &&
    frame &&
    !animated &&
    (canvas.width !== frame.width || canvas.height !== frame.height)
  )
    return null;
  const size = canvas ?? frame;
  if (!size) return null;
  const body = concat(kept);
  const header = new Uint8Array(12);
  header.set(b.subarray(0, 4), 0);
  const riff = body.length + 4;
  header.set([riff & 0xff, (riff >> 8) & 0xff, (riff >> 16) & 0xff, (riff >>> 24) & 0xff], 4);
  header.set(b.subarray(8, 12), 8);
  return { mediaType: "image/webp", ...size, bytes: concat([header, body]) };
}
