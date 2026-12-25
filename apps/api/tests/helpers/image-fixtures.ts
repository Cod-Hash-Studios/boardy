/**
 * Small images built byte by byte, carrying a GPS position in EXIF and XMP as
 * a phone camera writes it. Only the structure is real; the pixels do not decode, which no reader of ours needs.
 */

export const GPS = "GPSLatitude=48/1,51/1,30/1N";
export const XMP_GPS = 'exif:GPSLatitude="48,51.5N"';

const ascii = (value: string) => [...new TextEncoder().encode(value)];
const u16be = (value: number) => [(value >> 8) & 0xff, value & 0xff];
const u32be = (value: number) => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];
const u16le = (value: number) => [value & 0xff, (value >> 8) & 0xff];
const u24le = (value: number) => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff];
const u32le = (value: number) => [...u16le(value & 0xffff), ...u16le(value >>> 16)];

export interface FixtureOptions {
  width: number;
  height: number;
  exif?: boolean;
  xmp?: boolean;
  /** The strip must keep it. */
  icc?: boolean;
  /**
   * Segments no metadata list names, each carrying the GPS position, which the
   * strip must still drop (a non-ICC APP2, a non-Adobe APP14, PNG `caBX`, unknown chunks).
   */
  unforeseen?: boolean;
  /** A JPEG's Exif Orientation (1 to 8), in a real TIFF directory beside a tag holding the GPS position. */
  orientation?: number;
  littleEndian?: boolean;
  /** Fill bytes (`FF`) before two of a JPEG's markers, which the format allows (ITU T.81, B.1.1.2). */
  fill?: boolean;
}

function exifDirectory(orientation: number, little: boolean): number[] {
  const u16 = little ? u16le : u16be;
  const u32 = little ? u32le : u32be;
  const make = ascii(GPS);
  return [
    ...ascii(little ? "II" : "MM"),
    ...u16(42),
    ...u32(8),
    ...u16(2),
    ...[...u16(0x010f), ...u16(2), ...u32(make.length), ...u32(8 + 2 + 24 + 4)],
    ...[...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), ...u16(0)],
    ...u32(0),
    ...make,
  ];
}

const XMP_PACKET = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description ${XMP_GPS}/></x:xmpmeta>`;
const EXIF_BODY = [...ascii("MM"), 0, 42, ...ascii(GPS)];

function jpegSegment(marker: number, body: number[]): number[] {
  return [0xff, marker, ...u16be(body.length + 2), ...body];
}

/** A baseline JPEG: two scans, the second after a Huffman table, as a progressive one has. */
export function jpegImage(options: FixtureOptions): Uint8Array {
  const entropy = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78];
  const scan = jpegSegment(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 0x3f, 0]);
  return new Uint8Array([
    0xff,
    0xd8,
    ...jpegSegment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...(options.orientation
      ? jpegSegment(0xe1, [
          ...ascii("Exif"),
          0,
          0,
          ...exifDirectory(options.orientation, options.littleEndian === true),
        ])
      : []),
    ...(options.exif
      ? [
          ...jpegSegment(0xe1, [...ascii("Exif"), 0, 0, ...EXIF_BODY]),
          ...jpegSegment(0xed, ascii(`Photoshop 3.0 ${GPS}`)),
          ...jpegSegment(0xfe, ascii(`taken at ${GPS}`)),
        ]
      : []),
    ...(options.xmp
      ? jpegSegment(0xe1, [...ascii("http://ns.adobe.com/xap/1.0/"), 0, ...ascii(XMP_PACKET)])
      : []),
    ...(options.icc ? jpegSegment(0xe2, [...ascii("ICC_PROFILE"), 0, 1, 1, 1, 2, 3, 4]) : []),
    ...(options.unforeseen
      ? [
          ...jpegSegment(0xe2, [...ascii("MPF"), 0, ...ascii(GPS)]),
          ...jpegSegment(0xee, [...ascii("NotAdobe"), ...ascii(GPS)]),
        ]
      : []),
    ...(options.fill ? [0xff, 0xff] : []),
    ...jpegSegment(0xdb, [0, ...Array.from({ length: 64 }, (_, i) => i + 1)]),
    ...(options.fill ? [0xff] : []),
    ...jpegSegment(0xc0, [
      8,
      ...u16be(options.height),
      ...u16be(options.width),
      3,
      1,
      0x22,
      0,
      2,
      0x11,
      1,
      3,
      0x11,
      1,
    ]),
    ...scan,
    ...entropy,
    ...jpegSegment(0xc4, [0, 1, ...Array(15).fill(0), 7]),
    ...scan,
    ...entropy,
    0xff,
    0xd9,
  ]);
}

const JPEG_NAMES: Record<number, string> = {
  192: "SOF0",
  196: "DHT",
  217: "EOI",
  218: "SOS",
  219: "DQT",
  224: "APP0",
  225: "APP1",
  226: "APP2",
  237: "APP13",
  254: "COM",
};

/** Reads only JPEGs these fixtures build. */
export function segmentsOfJpeg(bytes: Uint8Array): string[] {
  const names: string[] = [];
  let at = 2;
  while (at + 1 < bytes.length) {
    const marker = bytes[at + 1] ?? 0;
    names.push(JPEG_NAMES[marker] ?? marker.toString(16));
    if (marker === 0xd9) break;
    at += 2 + (((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));
    if (marker === 0xda) {
      while (
        at + 1 < bytes.length &&
        !(
          bytes[at] === 0xff &&
          (bytes[at + 1] ?? 0) !== 0 &&
          ((bytes[at + 1] ?? 0) & 0xf8) !== 0xd0
        )
      )
        at++;
    }
  }
  return names;
}

function pngChunk(type: string, data: number[]): number[] {
  const typed = [...ascii(type), ...data];
  return [...u32be(data.length), ...typed, ...u32be(Bun.hash.crc32(new Uint8Array(typed)))];
}

export function pngImage(options: FixtureOptions): Uint8Array {
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...pngChunk("IHDR", [...u32be(options.width), ...u32be(options.height), 8, 6, 0, 0, 0]),
    ...(options.exif
      ? [
          ...pngChunk("eXIf", EXIF_BODY),
          ...pngChunk("tEXt", [...ascii("Comment"), 0, ...ascii(GPS)]),
          ...pngChunk("tIME", [0x07, 0xea, 11, 22, 10, 0, 0]),
        ]
      : []),
    ...(options.xmp
      ? pngChunk("iTXt", [...ascii("XML:com.adobe.xmp"), 0, 0, 0, 0, 0, ...ascii(XMP_PACKET)])
      : []),
    ...(options.unforeseen
      ? [...pngChunk("caBX", ascii(`c2pa stds.exif ${GPS}`)), ...pngChunk("prVt", ascii(GPS))]
      : []),
    ...pngChunk("IDAT", [0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]),
    ...pngChunk("IEND", []),
  ]);
}

function riffChunk(fourcc: string, data: number[]): number[] {
  return [...ascii(fourcc), ...u32le(data.length), ...data, ...(data.length % 2 ? [0] : [])];
}

/** A lossy WebP in its extended form, VP8X first, as a phone writes one with metadata. */
export function webpImage(options: FixtureOptions): Uint8Array {
  const flags = (options.exif ? 0x08 : 0) | (options.xmp ? 0x04 : 0);
  const canvas = (side: number) => u24le(Math.max(side, 1) - 1);
  const body = [
    ...ascii("WEBP"),
    ...riffChunk("VP8X", [flags, 0, 0, 0, ...canvas(options.width), ...canvas(options.height)]),
    ...riffChunk("VP8 ", [
      0x10,
      0x02,
      0x00,
      0x9d,
      0x01,
      0x2a,
      ...u16le(options.width),
      ...u16le(options.height),
      1,
      2,
      3,
    ]),
    ...(options.exif ? riffChunk("EXIF", EXIF_BODY) : []),
    ...(options.xmp ? riffChunk("XMP ", ascii(XMP_PACKET)) : []),
    ...(options.unforeseen ? riffChunk("ZZZZ", ascii(GPS)) : []),
  ];
  return new Uint8Array([...ascii("RIFF"), ...u32le(body.length), ...body]);
}

/**
 * A real 8 by 6 CMYK JPEG whose Adobe APP14 names its YCCK transform. Made with
 * `magick -size 8x6 gradient:red-blue -colorspace CMYK`, then
 * `exiftool -GPSLatitude=48.8566 -GPSLongitude=2.3522 -XMP:GPSLatitude="48,51.4N"`.
 */
export const CMYK_JPEG = Uint8Array.from(
  atob(
    [
      "/9j/4QCgRXhpZgAATU0AKgAAAAgAAgITAAMAAAABAAEAAIglAAQAAAABAAAAJgAAAAAABQAAAAEAAAAEAgMAAAABAAIAAAAC",
      "TgAAAAACAAUAAAADAAAAaAADAAIAAAACRQAAAAAEAAUAAAADAAAAgAAAAAAAAAAwAAAAAQAAADMAAAABAAACUgAAABkAAAAC",
      "AAAAAQAAABUAAAABAAAAxgAAABn/4QsRaHR0cDovL25zLmFkb2JlLmNvbS94YXAvMS4wLwA8P3hwYWNrZXQgYmVnaW49J++7",
      "vycgaWQ9J1c1TTBNcENlaGlIenJlU3pOVGN6a2M5ZCc/Pgo8eDp4bXBtZXRhIHhtbG5zOng9J2Fkb2JlOm5zOm1ldGEvJyB4",
      "OnhtcHRrPSdJbWFnZTo6RXhpZlRvb2wgMTMuMzYnPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5",
      "OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnPgoKIDxyZGY6RGVzY3JpcHRpb24gcmRmOmFib3V0PScnCiAgeG1sbnM6ZXhpZj0n",
      "aHR0cDovL25zLmFkb2JlLmNvbS9leGlmLzEuMC8nPgogIDxleGlmOkdQU0xhdGl0dWRlPjQ4LDUxLjROPC9leGlmOkdQU0xh",
      "dGl0dWRlPgogPC9yZGY6RGVzY3JpcHRpb24+CjwvcmRmOlJERj4KPC94OnhtcG1ldGE+CiAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgCiAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgCiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAog",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
      "ICAgICAgICAgICAgICAgICAgICAgICAgICAgCjw/eHBhY2tldCBlbmQ9J3cnPz7/7gAOQWRvYmUAZAAAAAAC/9sAQwADAgID",
      "AgIDAwMDBAMDBAUIBQUEBAUKBwcGCAwKDAwLCgsLDQ4SEA0OEQ4LCxAWEBETFBUVFQwPFxgWFBgSFBUU/9sAQwEDBAQFBAUJ",
      "BQUJFA0LDRQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU/8AAFAgABgAIBAERAAIR",
      "AQMRAQQRAP/EABQAAQAAAAAAAAAAAAAAAAAAAAj/xAAeEAABAQkAAAAAAAAAAAAAAAAAFwECBAdVV5Kj0f/EABUBAQEAAAAA",
      "AAAAAAAAAAAAAAcI/8QAHBEAAAYDAAAAAAAAAAAAAAAAAAEEF5HhBlJU/9oADgQBAAIRAxEEAAA/AFsj0ZWm4EdvvlG5RYAm",
      "CTdRxQdqYzNuFre4f//Z",
    ].join(""),
  ),
  (c) => c.charCodeAt(0),
);
