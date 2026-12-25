import { beforeEach, describe, expect, it } from "bun:test";
import { SCREENS_JOBS } from "@app/types/modules/screens/jobs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { and, eq, like } from "drizzle-orm";
import { boardFiles } from "../../../src/db/schema";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { expectFail } from "../../helpers/assertions";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { sendsJobs } from "../../helpers/jobs";
import { GET, POST, PUT, withAuth } from "../../helpers/request";
import {
  base64,
  fillScreens,
  maquettesOf,
  ONE_PIXEL_PNG,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** BRD-06: a video placed on a board, sent in parts, kept whole and played by ranges. */
const app = createTestApp();
const store = startScreensStore();

// A board's copy enqueues its screens' drawings.
sendsJobs(SCREENS_JOBS);

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  store.reset();
  startScreensStore();
});

type Answer<T> = { data: T };
const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });

/** An MP4's first bytes, its `ftyp` box, then `size` bytes in all. */
function mp4(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let at = 0; at < size; at++) bytes[at] = (at * 31 + 7) % 251;
  bytes.set([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")], 0);
  return bytes;
}

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

async function board() {
  const { org } = await signInMember("owner");
  return { org, ...(await maquettesOf(org.id)) };
}

type Sent = { status: number; json: Answer<{ file: { fileKey: string; url: string } | null }> };

/** Begun with its first part, as the board's page begins it. */
function start(boardId: string, video: Uint8Array, declared: Record<string, unknown> = {}) {
  return POST<
    Answer<{ upload: string; partBytes: number; file: { fileKey: string; url: string } | null }>
  >(
    app,
    `/api/v1/boards/${boardId}/videos`,
    {
      mediaType: "video/mp4",
      size: video.byteLength,
      sha256: sha256(video),
      data: base64(video.subarray(0, SCREEN_LIMITS.videoPartBytes)),
      ...declared,
    },
    key(),
  );
}

/** Begun, then each part after in turn; the last answer. */
async function send(
  boardId: string,
  video: Uint8Array,
  declared: Record<string, unknown> = {},
  to = boardId,
): Promise<Sent> {
  const partBytes = SCREEN_LIMITS.videoPartBytes;
  const begun = await start(boardId, video, declared);
  let last: Sent = begun;
  for (let part = 2; begun.status === 201 && (part - 1) * partBytes < video.byteLength; part++) {
    last = await PUT<Answer<{ file: { fileKey: string; url: string } | null }>>(
      app,
      `/api/v1/boards/${to}/videos`,
      {
        upload: begun.json.data.upload,
        part,
        data: base64(video.subarray((part - 1) * partBytes, part * partBytes)),
      },
      key(),
    );
    if (last.status !== 200) return last;
  }
  return last;
}

describe("a board's videos (BRD-06)", () => {
  it("BRD-06: a video sent in parts is kept whole, sits on the page in its image, and plays by ranges", async () => {
    const { boardId, pageId, projectId } = await board();
    const video = mp4(SCREEN_LIMITS.videoPartBytes + 5000);

    const sent = await send(boardId, video);
    expect(sent.status).toBe(200);
    const file = sent.json.data.file;
    if (!file) throw new Error("the last part answered no file");
    expect(store.objects.get(file.fileKey)?.bytes).toEqual(video);
    const rows = await db.select().from(boardFiles).where(like(boardFiles.mediaType, "video/%"));
    expect(rows).toEqual([
      expect.objectContaining({
        fileKey: file.fileKey,
        mediaType: "video/mp4",
        sizeBytes: video.byteLength,
      }),
    ]);

    // Its first frame, an image of the board, is the object; the video rides on it.
    const poster = await POST<Answer<{ fileKey: string }>>(
      app,
      `/api/v1/boards/${boardId}/files`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      key(),
    );
    const id = crypto.randomUUID();
    const placed = await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      {
        changes: [
          {
            op: "create",
            id,
            kind: "object",
            x: 0,
            y: 0,
            w: 320,
            h: 180,
            object: {
              kind: "image",
              fileKey: poster.json.data.fileKey,
              video: { fileKey: file.fileKey },
            },
          },
        ],
      },
      key(),
    );
    expect(placed.status).toBe(200);
    const page = await GET<
      Answer<{ nodes: { id: string; object: { video?: { fileKey: string; url?: string } } }[] }>
    >(app, `/api/v1/pages/${pageId}`, withAuth());
    const shown = page.json.data.nodes.find((node) => node.id === id)?.object.video;
    expect(shown?.fileKey).toBe(file.fileKey);
    const url = shown?.url ?? "";
    expect(url).toStartWith("http://localhost:3003/b/");

    // Played by ranges, never read whole: a range asked, and an open one cut at 4 MiB.
    const first = await serveScreensFile(url, "bytes=0-99");
    expect(first?.status).toBe(206);
    expect(first?.headers["Content-Type"]).toBe("video/mp4");
    expect(first?.headers["Content-Range"]).toBe(`bytes 0-99/${video.byteLength}`);
    expect(first?.body).toEqual(video.subarray(0, 100));
    const open = await serveScreensFile(url, "bytes=100-");
    expect(open?.headers["Content-Range"]).toBe(
      `bytes 100-${100 + 4 * 1024 * 1024 - 1}/${video.byteLength}`,
    );
    const tail = await serveScreensFile(url, `bytes=${video.byteLength - 10}-`);
    expect(tail?.body).toEqual(video.subarray(video.byteLength - 10));
    expect((await serveScreensFile(url, `bytes=${video.byteLength}-`))?.status).toBe(416);

    // A board copied brings its video, copied by the store itself, never read here.
    const reads = store.requests.length;
    const copied = await POST(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { projectId, name: "Copie" },
      key(),
    );
    expect(copied.status).toBe(201);
    const videos = await db
      .select({ fileKey: boardFiles.fileKey })
      .from(boardFiles)
      .where(like(boardFiles.mediaType, "video/%"));
    expect(videos).toHaveLength(2);
    const copy = videos.find((one) => one.fileKey !== file.fileKey)?.fileKey ?? "";
    expect(store.objects.get(copy)?.bytes).toEqual(video);
    expect(
      store.requests
        .slice(reads)
        .filter((request) => request.method === "GET" && request.key === file.fileKey),
    ).toHaveLength(0);
  });

  it("refuses a video whose bytes are not those declared, and one whose bytes are no video", async () => {
    const { boardId } = await board();
    const video = mp4(4000);

    const unlike = await send(boardId, video, { sha256: sha256(mp4(4001)) });
    expect(unlike.status).toBe(409);
    expectFail(unlike.json, "CONFLICT");

    const text = new TextEncoder().encode("<html>no video</html>");
    const refused = await send(boardId, text);
    expect(refused.status).toBe(415);
    expectFail(refused.json, "FILE_TYPE_REFUSED");
    // Neither is a file of the board, nor left whole in the store.
    expect(
      await db.select().from(boardFiles).where(like(boardFiles.mediaType, "video/%")),
    ).toHaveLength(0);
    expect([...store.objects.keys()].filter((name) => name.includes("board-file"))).toHaveLength(0);
  });

  it("past the organization's bound, begins nothing in the store, and leaves no part of one begun before", async () => {
    const { boardId, pageId, org } = await board();
    const video = mp4(SCREEN_LIMITS.videoPartBytes + 3000);
    const begun = await start(boardId, video);
    expect(begun.status).toBe(201);
    expect(store.uploads.size).toBe(1);
    await fillScreens(org.id, boardId, pageId, 1, SCREEN_LIMITS.boundBytes);

    const second = await PUT(
      app,
      `/api/v1/boards/${boardId}/videos`,
      {
        upload: begun.json.data.upload,
        part: 2,
        data: base64(video.subarray(SCREEN_LIMITS.videoPartBytes)),
      },
      key(),
    );
    expect(second.status).toBe(403);
    expectFail(second.json, "ORGANIZATION_BOUNDS_REACHED");
    expect(store.uploads.size).toBe(0);

    const before = store.requests.length;
    const refused = await start(boardId, video);
    expect(refused.status).toBe(403);
    expectFail(refused.json, "ORGANIZATION_BOUNDS_REACHED");
    expect(store.requests).toHaveLength(before);
  });

  it("refuses a video past 200 MB before a byte is sent, and an upload sent to another board", async () => {
    const { boardId, org } = await board();
    const huge = await start(boardId, mp4(100), { size: SCREEN_LIMITS.videoBytes + 1 });
    expect(huge.status).toBe(413);
    expectFail(huge.json, "FILE_TOO_LARGE");
    expect(store.requests).toHaveLength(0);

    // Two parts, the second sent to another board of the organization.
    const video = mp4(SCREEN_LIMITS.videoPartBytes + 3000);
    const other = (await maquettesOf(org.id)).boardId;
    const elsewhere = await send(boardId, video, {}, other);
    expect(elsewhere.status).toBe(409);
    expectFail(elsewhere.json, "CONFLICT");
    expect(
      await db
        .select()
        .from(boardFiles)
        .where(and(eq(boardFiles.boardId, other), like(boardFiles.mediaType, "video/%"))),
    ).toHaveLength(0);
  });
});
