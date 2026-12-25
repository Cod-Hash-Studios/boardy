import { describe, expect, it } from "bun:test";
import { imageSize } from "../../../../src/modules/screens/sniff";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(Buffer.concat(parts.map((part) => Buffer.from(part as string, "latin1"))));
/** A JPEG's header: its EXIF orientation when it has one, a table, then its frame, 400 by 300. */
const jpeg = (orientation?: number) =>
  bytes(
    [0xff, 0xd8],
    orientation
      ? [
          0xff,
          0xe1,
          0,
          34,
          ...Buffer.from("Exif\0\0II*\0"),
          ...[8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0],
        ]
      : [],
    [0xff, 0xc4, 0, 4, 1, 2],
    [0xff, 0xc0, 0, 11, 8, 0x01, 0x2c, 0x01, 0x90, 1, 0, 0, 0],
  );

describe("an image's own size, read from its header", () => {
  it.each([
    ["a GIF", bytes("GIF89a", [0xb0, 0x04, 0x2c, 0x01]), { w: 1200, h: 300 }],
    ["a JPEG, past its tables", jpeg(), { w: 400, h: 300 }],
    ["a JPEG upright", jpeg(1), { w: 400, h: 300 }],
    ["a photograph turned by its EXIF", jpeg(6), { w: 300, h: 400 }],
    [
      "a lossy WebP",
      bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 ", Array(10).fill(0), [0x90, 0x01, 0x2c, 0x01]),
      { w: 400, h: 300 },
    ],
    [
      "a lossless WebP",
      bytes("RIFF", [0, 0, 0, 0], "WEBPVP8L", [0, 0, 0, 0, 0x2f], [0x8f, 0xc1, 0x4a, 0]),
      { w: 400, h: 300 },
    ],
    [
      "an extended WebP",
      bytes("RIFF", [0, 0, 0, 0], "WEBPVP8X", Array(8).fill(0), [0x8f, 1, 0, 0x2b, 1, 0]),
      { w: 400, h: 300 },
    ],
  ] as const)("%s", (_, file, size) => {
    expect(imageSize(file)).toEqual(size);
  });

  it("answers none for a file cut short, one of no size and what is no image", () => {
    expect(imageSize(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16]))).toBeNull();
    expect(imageSize(bytes("GIF89a", [0, 0, 0, 0]))).toBeNull();
    expect(imageSize(bytes("%PDF-1.7"))).toBeNull();
  });
});
