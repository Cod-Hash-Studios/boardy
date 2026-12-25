/**
 * A silent WebM of one video track (https://www.webmproject.org/docs/container/), written around
 * the frames the browser encoded: its headers, its one cue, then one cluster holding them all. One
 * cluster holds `MAX_SECONDS` at most, a block naming its instant in it on 16 bits.
 */

export interface EncodedFrame {
  /** Its instant, in milliseconds from the first. */
  at: number;
  /** Decoded alone, where a browser starts or seeks. */
  key: boolean;
  data: Uint8Array;
}

const MAX_SECONDS = 32;

const ID = {
  ebml: 0x1a45dfa3,
  ebmlVersion: 0x4286,
  ebmlReadVersion: 0x42f7,
  ebmlMaxIdLength: 0x42f2,
  ebmlMaxSizeLength: 0x42f3,
  docType: 0x4282,
  docTypeVersion: 0x4287,
  docTypeReadVersion: 0x4285,
  segment: 0x18538067,
  info: 0x1549a966,
  timestampScale: 0x2ad7b1,
  duration: 0x4489,
  muxingApp: 0x4d80,
  writingApp: 0x5741,
  tracks: 0x1654ae6b,
  trackEntry: 0xae,
  trackNumber: 0xd7,
  trackUid: 0x73c5,
  trackType: 0x83,
  codecId: 0x86,
  video: 0xe0,
  pixelWidth: 0xb0,
  pixelHeight: 0xba,
  cues: 0x1c53bb6b,
  cuePoint: 0xbb,
  cueTime: 0xb3,
  cueTrackPositions: 0xb7,
  cueTrack: 0xf7,
  cueClusterPosition: 0xf1,
  cluster: 0x1f43b675,
  timestamp: 0xe7,
  simpleBlock: 0xa3,
} as const;

/** A number's bytes, the first the heaviest, `length` of them or as many as it needs. */
function uint(value: number, length = 0): Uint8Array {
  const bytes: number[] = [];
  for (let rest = value; rest > 0 || bytes.length < Math.max(1, length); )
    [rest] = [Math.floor(rest / 256), bytes.unshift(rest % 256)];
  return Uint8Array.from(bytes);
}

function float(value: number): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value);
  return bytes;
}

const ascii = (text: string) => new TextEncoder().encode(text);

/** An element: its id, its content's length on eight bytes, its content. */
function element(id: number, ...content: Uint8Array[]): Uint8Array {
  const size = uint(
    content.reduce((sum, bytes) => sum + bytes.byteLength, 0),
    8,
  );
  size[0] = 0x01;
  return new Uint8Array(Buffer.concat([uint(id), size, ...content]));
}

const TRACK = 1;

function simpleBlock(frame: EncodedFrame): Uint8Array {
  const at = uint(Math.round(frame.at), 2);
  return element(
    ID.simpleBlock,
    Uint8Array.of(0x80 | TRACK, ...at, frame.key ? 0x80 : 0),
    frame.data,
  );
}

export function webm(
  frames: readonly EncodedFrame[],
  {
    codec,
    width,
    height,
    seconds,
  }: {
    codec: "V_VP8" | "V_VP9";
    width: number;
    height: number;
    seconds: number;
  },
): Uint8Array {
  if (seconds > MAX_SECONDS) throw new Error(`A clip lasts ${MAX_SECONDS} seconds at most`);
  const info = element(
    ID.info,
    element(ID.timestampScale, uint(1_000_000)),
    element(ID.duration, float(seconds * 1000)),
    element(ID.muxingApp, ascii("boardy")),
    element(ID.writingApp, ascii("boardy")),
  );
  const tracks = element(
    ID.tracks,
    element(
      ID.trackEntry,
      element(ID.trackNumber, uint(TRACK)),
      element(ID.trackUid, uint(TRACK)),
      element(ID.trackType, uint(1)),
      element(ID.codecId, ascii(codec)),
      element(ID.video, element(ID.pixelWidth, uint(width)), element(ID.pixelHeight, uint(height))),
    ),
  );
  const cuesAt = (cluster: number) =>
    element(
      ID.cues,
      element(
        ID.cuePoint,
        element(ID.cueTime, uint(0)),
        element(
          ID.cueTrackPositions,
          element(ID.cueTrack, uint(TRACK)),
          element(ID.cueClusterPosition, uint(cluster, 4)),
        ),
      ),
    );
  // Before the cluster, so a browser that read the start may seek; as long whatever place it names.
  const cues = cuesAt(info.byteLength + tracks.byteLength + cuesAt(0).byteLength);
  return new Uint8Array(
    Buffer.concat([
      element(
        ID.ebml,
        element(ID.ebmlVersion, uint(1)),
        element(ID.ebmlReadVersion, uint(1)),
        element(ID.ebmlMaxIdLength, uint(4)),
        element(ID.ebmlMaxSizeLength, uint(8)),
        element(ID.docType, ascii("webm")),
        element(ID.docTypeVersion, uint(4)),
        element(ID.docTypeReadVersion, uint(2)),
      ),
      element(
        ID.segment,
        info,
        tracks,
        cues,
        element(ID.cluster, element(ID.timestamp, uint(0)), ...frames.map(simpleBlock)),
      ),
    ]),
  );
}
