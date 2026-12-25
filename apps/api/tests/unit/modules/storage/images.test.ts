import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import { MAX_IMAGE_SIDE, readImage } from "../../../../src/modules/storage/images";
import {
  CMYK_JPEG,
  GPS,
  jpegImage,
  pngImage,
  segmentsOfJpeg,
  webpImage,
  XMP_GPS,
} from "../../../helpers/image-fixtures";

const text = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);
const latin1 = (bytes: Uint8Array | undefined) => text(bytes ?? new Uint8Array());
const holdsMetadata = (bytes: Uint8Array) =>
  text(bytes).includes(GPS) || text(bytes).includes(XMP_GPS) || text(bytes).includes("Exif");

describe("an image read from its bytes", () => {
  for (const [name, build] of [
    ["jpeg", jpegImage],
    ["png", pngImage],
    ["webp", webpImage],
  ] as const) {
    it(`reads a ${name}'s type and size, and drops its EXIF and its XMP`, () => {
      const withMetadata = build({ width: 640, height: 480, exif: true, xmp: true });
      expect(holdsMetadata(withMetadata)).toBe(true);
      const read = readImage(withMetadata);
      expect(read).toMatchObject({ mediaType: `image/${name}`, width: 640, height: 480 });
      expect(holdsMetadata(read?.bytes ?? new Uint8Array())).toBe(false);
      // Byte for byte without metadata: no pixel re-encoded.
      expect(read?.bytes).toEqual(build({ width: 640, height: 480, exif: false, xmp: false }));
      // Stripping what is stripped changes nothing.
      expect(readImage(read?.bytes ?? new Uint8Array())?.bytes).toEqual(read?.bytes);
    });
  }

  it("keeps a JPEG's JFIF and ICC segments, and its scans after a second table", () => {
    const read = readImage(jpegImage({ width: 3, height: 2, exif: true, xmp: true, icc: true }));
    expect(segmentsOfJpeg(read?.bytes ?? new Uint8Array())).toEqual([
      "APP0",
      "APP2",
      "DQT",
      "SOF0",
      "SOS",
      "DHT",
      "SOS",
      "EOI",
    ]);
  });

  for (const [name, build] of [
    ["jpeg", jpegImage],
    ["png", pngImage],
    ["webp", webpImage],
  ] as const)
    it(`drops from a ${name} what no list of its metadata names: it keeps what an image needs alone`, () => {
      const read = readImage(build({ width: 9, height: 7, unforeseen: true }));
      expect(read?.bytes).toEqual(build({ width: 9, height: 7 }));
      expect(latin1(read?.bytes)).not.toContain(GPS);
    });

  it("keeps a CMYK JPEG's Adobe segment, the transform it decodes by, and drops its EXIF and XMP", () => {
    expect(latin1(CMYK_JPEG)).toContain("Adobe");
    expect(latin1(CMYK_JPEG)).toContain("GPS");
    const read = readImage(CMYK_JPEG);
    expect(read).toMatchObject({ mediaType: "image/jpeg", width: 8, height: 6 });
    const kept = read?.bytes ?? new Uint8Array();
    expect(latin1(kept)).toContain("Adobe");
    expect(latin1(kept)).not.toContain("Exif");
    expect(latin1(kept)).not.toContain("GPS");
    expect(latin1(kept)).not.toContain("http://ns.adobe.com/xap/");
    // The scan, the pixels, byte for byte.
    const scanOf = (bytes: Uint8Array) => {
      const at = latin1(bytes).indexOf("\xff\xda");
      return bytes.slice(at);
    };
    expect(scanOf(kept)).toEqual(scanOf(CMYK_JPEG));
  });

  /** The only segment the strip writes. */
  const orientationSegment = (orientation: number) =>
    new Uint8Array([
      ...[0xff, 0xe1, 0, 34],
      ...[0x45, 0x78, 0x69, 0x66, 0, 0],
      ...[0x4d, 0x4d, 0, 42, 0, 0, 0, 8],
      ...[0, 1],
      ...[0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0],
      ...[0, 0, 0, 0],
    ]);

  for (const littleEndian of [false, true])
    for (const [orientation, turned] of [
      [1, false],
      [2, false],
      [3, false],
      [4, false],
      [5, true],
      [6, true],
      [7, true],
      [8, true],
    ] as const)
      it(`keeps a JPEG's orientation ${orientation} (${littleEndian ? "II" : "MM"}) and nothing else of its Exif, and answers the size it is displayed at`, () => {
        // A portrait photo stored on its side, as the sensor read it.
        const photo = jpegImage({ width: 4000, height: 3000, orientation, littleEndian });
        expect(latin1(photo)).toContain(GPS);
        const read = readImage(photo);
        expect(read).toMatchObject(
          turned ? { width: 3000, height: 4000 } : { width: 4000, height: 3000 },
        );
        const kept = read?.bytes ?? new Uint8Array();
        expect(latin1(kept)).not.toContain(GPS);
        const plain = jpegImage({ width: 4000, height: 3000 });
        // Upright leaves no Exif at all. Turned or mirrored keeps the orientation alone.
        const segment = orientation === 1 ? new Uint8Array() : orientationSegment(orientation);
        const app0End = 2 + 2 + (((plain[4] ?? 0) << 8) | (plain[5] ?? 0));
        expect(kept).toEqual(
          new Uint8Array([...plain.slice(0, app0End), ...segment, ...plain.slice(app0End)]),
        );
        // Stripped again: the same bytes, the same displayed size.
        expect(readImage(kept)).toEqual(read);
      });

  it("reads an orientation from the first Exif segment alone, and none from a directory that runs past its segment", () => {
    const photo = jpegImage({ width: 40, height: 30, orientation: 6 });
    // The directory's count of entries, raised past what the segment holds.
    const count = latin1(photo).indexOf("MM\0*") + 8;
    const broken = photo.slice();
    broken[count] = 0xff;
    expect(readImage(broken)).toMatchObject({ width: 40, height: 30 });
    expect(latin1(readImage(broken)?.bytes)).not.toContain("Exif");
  });

  it("accepts a JPEG whose markers follow fill bytes, which the format allows", () => {
    const read = readImage(jpegImage({ width: 64, height: 48, fill: true, exif: true }));
    expect(read).toMatchObject({ mediaType: "image/jpeg", width: 64, height: 48 });
    expect(read?.bytes).toEqual(jpegImage({ width: 64, height: 48 }));
  });

  it("refuses what is no image of its types", () => {
    const html = new TextEncoder().encode("<!doctype html><script>alert(1)</script>");
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(readImage(html)).toBeNull();
    expect(readImage(svg)).toBeNull();
    expect(readImage(new Uint8Array())).toBeNull();
    // A JPEG's first bytes before a body that is not one.
    expect(readImage(new Uint8Array([0xff, 0xd8, 0xff, ...html]))).toBeNull();
  });

  it("refuses a side of 0 or past its bound", () => {
    for (const build of [jpegImage, pngImage, webpImage]) {
      expect(readImage(build({ width: 0, height: 10 }))).toBeNull();
      expect(readImage(build({ width: 10, height: MAX_IMAGE_SIDE + 1 }))).toBeNull();
      expect(readImage(build({ width: MAX_IMAGE_SIDE, height: 1 }))).not.toBeNull();
    }
  });

  it("refuses a JPEG segment whose length is under 2 or runs past the end", () => {
    const image = jpegImage({ width: 4, height: 4 });
    // The APP0 segment's length, at bytes 4 and 5.
    for (const length of [0, 1, 0xffff]) {
      const broken = image.slice();
      broken[4] = length >> 8;
      broken[5] = length & 0xff;
      expect(readImage(broken)).toBeNull();
    }
  });

  it("never throws, and answers an image within its bounds or nothing, whatever the bytes", () => {
    const images = [
      ...[jpegImage, pngImage, webpImage].map((build) =>
        build({ width: 33, height: 17, exif: true, xmp: true }),
      ),
      // A directory to walk and fill bytes to skip, cut and changed anywhere.
      jpegImage({ width: 33, height: 17, orientation: 6, fill: true }),
      jpegImage({ width: 33, height: 17, orientation: 8, littleEndian: true }),
    ];
    fc.assert(
      fc.property(
        fc.oneof(
          // Random bytes behind each signature.
          fc
            .tuple(fc.constantFrom(...images), fc.uint8Array({ maxLength: 200 }), fc.nat())
            .map(([image, noise, at]) => {
              const cut = at % image.length;
              return new Uint8Array([...image.slice(0, cut), ...noise]);
            }),
          // An image truncated anywhere, or one byte of it changed.
          fc
            .tuple(fc.constantFrom(...images), fc.nat(), fc.integer({ min: 0, max: 255 }))
            .map(([image, at, byte]) => {
              const changed = image.slice();
              changed[at % image.length] = byte;
              return at % 2 === 0 ? changed : image.slice(0, at % image.length);
            }),
          fc.uint8Array({ maxLength: 300 }),
        ),
        (bytes) => {
          const read = readImage(bytes);
          if (read === null) return;
          expect(read.width).toBeGreaterThanOrEqual(1);
          expect(read.width).toBeLessThanOrEqual(MAX_IMAGE_SIDE);
          expect(read.height).toBeGreaterThanOrEqual(1);
          expect(read.height).toBeLessThanOrEqual(MAX_IMAGE_SIDE);
          expect(read.bytes.length).toBeLessThanOrEqual(bytes.length);
          expect(readImage(read.bytes)?.bytes).toEqual(read.bytes);
        },
      ),
      { seed: 20261122, numRuns: 3000 },
    );
  });
});
