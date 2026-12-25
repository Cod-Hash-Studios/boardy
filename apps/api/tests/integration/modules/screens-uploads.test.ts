import { beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { and, eq } from "drizzle-orm";
import { auditLog, screenAssets, screens } from "../../../src/db/schema";
import { spendThrottle } from "../../../src/modules/rate-limit";
import { boardToken } from "../../../src/modules/screens/addresses";
import { createScreensOrigin } from "../../../src/modules/screens/listener";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { UPLOADS } from "../../../src/modules/screens/service/budget";
import { expectFail } from "../../helpers/assertions";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { GET, withAgent } from "../../helpers/request";
import { fillScreens, maquettesOf, ONE_PIXEL_PNG, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** An asset sent in raw bytes to an upload address, never in base64. */
const app = createTestApp();
const origin = createScreensOrigin();
const store = startScreensStore();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  store.reset();
  startScreensStore();
});

type Address = {
  path: string;
  url: string;
  method: "PUT";
  headers: { "Content-Type": string };
  size: number;
  expiresAt: string;
  command: string;
};

/** An agent of the owner over Pomelo, the link's secret its door. */
async function pomelo() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
  return { org, secret: link.secret, link, ...made };
}

function addressFor(secret: string, projectId: string, query: Record<string, string | number>) {
  const search = new URLSearchParams(
    Object.entries(query).map(([name, value]) => [name, String(value)]),
  );
  return GET<{ data: Address }>(
    app,
    `/api/v1/projects/${projectId}/upload-address?${search}`,
    withAgent(secret),
  );
}

/** The `PUT` an agent's terminal sends, `curl --upload-file`. */
async function send(url: string, bytes: Uint8Array, contentType: string) {
  const answer = await origin.request(new URL(url).pathname, {
    method: "PUT",
    body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
    headers: { "content-type": contentType, "content-length": String(bytes.byteLength) },
  });
  return { status: answer.status, json: (await answer.json()) as Record<string, unknown> };
}

/** An MP4 of `size` bytes, its `ftyp` box first. */
function mp4(size: number): Uint8Array {
  const bytes = new Uint8Array(size).map((_, at) => (at * 17 + 3) % 251);
  bytes.set([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")], 0);
  return bytes;
}

describe("an asset sent in raw bytes to an upload address", () => {
  it("is written as the asset once, audited as the agent who asked, and the address then refuses", async () => {
    const { org, secret, projectId } = await pomelo();
    const asked = await addressFor(secret, projectId, {
      name: "logo.png",
      mediaType: "image/png",
      size: ONE_PIXEL_PNG.byteLength,
    });
    expect(asked.status).toBe(200);
    const address = asked.json.data;
    expect(address).toMatchObject({
      path: "assets/logo.png",
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      size: ONE_PIXEL_PNG.byteLength,
    });
    expect(address.url).toStartWith("http://localhost:3003/u/");
    expect(address.command).toContain(`--upload-file "<file>"`);
    expect(address.command).toContain(address.url);

    const sent = await send(address.url, ONE_PIXEL_PNG, "image/png");
    expect(sent.status).toBe(201);
    expect(sent.json).toMatchObject({ path: "assets/logo.png", size: ONE_PIXEL_PNG.byteLength });
    const [asset] = await db
      .select()
      .from(screenAssets)
      .where(and(eq(screenAssets.projectId, projectId), eq(screenAssets.name, "logo.png")));
    expect(asset?.mediaType).toBe("image/png");
    expect(store.objects.get(asset?.fileKey ?? "")?.bytes).toEqual(ONE_PIXEL_PNG);
    const [entry] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.organizationId, org.id), eq(auditLog.action, "asset.written")));
    expect(entry?.actorKind).toBe("agent");

    // Its screens load it; the address took its one file.
    const again = await send(address.url, ONE_PIXEL_PNG, "image/png");
    expect(again.status).toBe(409);
    expect(again.json.code).toBe("UPLOAD_ADDRESS_USED");
  });

  it("refuses another type than asked, bytes unlike their type, and more or fewer bytes than asked", async () => {
    const { secret, projectId } = await pomelo();
    const ask = (size: number) =>
      addressFor(secret, projectId, { name: "logo.png", mediaType: "image/png", size });

    const typed = await send(
      (await ask(ONE_PIXEL_PNG.byteLength)).json.data.url,
      ONE_PIXEL_PNG,
      "image/jpeg",
    );
    expect(typed.status).toBe(415);
    const page = new TextEncoder().encode("<html>no image</html>");
    const unlike = await send((await ask(page.byteLength)).json.data.url, page, "image/png");
    expect(unlike.status).toBe(415);
    const longer = await send((await ask(10)).json.data.url, ONE_PIXEL_PNG, "image/png");
    expect(longer.status).toBe(413);
    expect(await db.select().from(screenAssets)).toHaveLength(0);

    // Past an image's 10 MB, refused before any address is given; a name of another type too.
    const huge = await ask(SCREEN_LIMITS.fileBytes + 1);
    expect(huge.status).toBe(413);
    expectFail(huge.json, "FILE_TOO_LARGE");
    const misnamed = await addressFor(secret, projectId, {
      name: "logo.jpg",
      mediaType: "image/png",
      size: 100,
    });
    expect(misnamed.status).toBe(415);
    expectFail(misnamed.json, "FILE_TYPE_REFUSED");
  });

  it("refuses an address made up or changed, and a project the link does not reach", async () => {
    const { secret, projectId, org } = await pomelo();
    const address = (
      await addressFor(secret, projectId, {
        name: "logo.png",
        mediaType: "image/png",
        size: ONE_PIXEL_PNG.byteLength,
      })
    ).json.data;
    const [payload, signature] = (new URL(address.url).pathname.split("/").pop() ?? "").split(".");
    const changed = `${payload}x.${signature}`;
    const forged = await send(`http://localhost:3003/u/${changed}`, ONE_PIXEL_PNG, "image/png");
    expect(forged.status).toBe(404);

    const other = await maquettesOf(org.id);
    const outside = await addressFor(secret, other.projectId, {
      name: "logo.png",
      mediaType: "image/png",
      size: ONE_PIXEL_PNG.byteLength,
    });
    expect(outside.status).toBe(404);
    expectFail(outside.json, "PROJECT_NOT_FOUND");
  });

  it("past the organization's bound or its link's budget, stores nothing and takes the file later", async () => {
    const { org, secret, link, projectId, boardId, pageId } = await pomelo();
    const ask = async (name: string) =>
      (
        await addressFor(secret, projectId, {
          name,
          mediaType: "image/png",
          size: ONE_PIXEL_PNG.byteLength,
        })
      ).json.data.url;
    const [full, spent] = [await ask("full.png"), await ask("spent.png")];
    await fillScreens(org.id, boardId, pageId, 1, SCREEN_LIMITS.boundBytes);
    const past = await send(full, ONE_PIXEL_PNG, "image/png");
    expect(past.status).toBe(403);
    expect(past.json.code).toBe("ORGANIZATION_BOUNDS_REACHED");
    await db.delete(screens).where(eq(screens.organizationId, org.id));
    expect((await send(full, ONE_PIXEL_PNG, "image/png")).status).toBe(201);

    await spendThrottle([UPLOADS.key(link.id)], UPLOADS.rule);
    const stored = store.requests.length;
    const refused = await send(spent, ONE_PIXEL_PNG, "image/png");
    expect(refused.status).toBe(429);
    expect(refused.json.code).toBe("RATE_LIMITED");
    expect(store.requests).toHaveLength(stored);
  });

  it("leaves no part in the store of a video cut on its way", async () => {
    const { secret, projectId } = await pomelo();
    const video = mp4(SCREEN_LIMITS.videoPartBytes * 2 + 1234);
    const { url } = (
      await addressFor(secret, projectId, {
        name: "demo.mp4",
        mediaType: "video/mp4",
        size: video.byteLength + 1000,
      })
    ).json.data;
    const answer = await origin.request(new URL(url).pathname, {
      method: "PUT",
      body: new Blob([video as Uint8Array<ArrayBuffer>]),
      headers: { "content-type": "video/mp4" },
    });
    expect(answer.status).toBe(413);
    // It was begun in the store, and is no more.
    expect(store.requests.map((one) => one.method)).toContain("POST");
    expect(store.uploads.size).toBe(0);
  });

  it("refuses a file still coming after 50 minutes, before the cleanup takes its parts", async () => {
    const { secret, projectId } = await pomelo();
    const video = mp4(SCREEN_LIMITS.videoPartBytes * 2 + 1234);
    const { url } = (
      await addressFor(secret, projectId, {
        name: "demo.mp4",
        mediaType: "video/mp4",
        size: video.byteLength,
      })
    ).json.data;
    const begun = Date.now();
    let sent = 0;
    // A slow link: the last bytes come 51 minutes after the first.
    const slow = new ReadableStream<Uint8Array>({
      pull(controller) {
        const piece = video.subarray(sent, sent + 4 * 1024 * 1024);
        sent += piece.byteLength;
        if (sent === video.byteLength) setSystemTime(new Date(begun + 51 * 60_000));
        controller.enqueue(piece);
        if (sent === video.byteLength) controller.close();
      },
    });
    try {
      const answer = await origin.request(new URL(url).pathname, {
        method: "PUT",
        body: slow,
        headers: { "content-type": "video/mp4" },
      });
      expect(answer.status).toBe(408);
      expect(store.uploads.size).toBe(0);
      expect(store.objects.size).toBe(0);
    } finally {
      setSystemTime();
    }
  });

  it("takes a video as a stream, a part at a time, and serves it by ranges", async () => {
    const { secret, projectId, boardId } = await pomelo();
    const video = mp4(SCREEN_LIMITS.videoPartBytes * 2 + 1234);
    const asked = await addressFor(secret, projectId, {
      name: "demo.mp4",
      mediaType: "video/mp4",
      size: video.byteLength,
    });
    expect(asked.status).toBe(200);
    const address = asked.json.data;
    const sent = await send(address.url, video, "video/mp4");
    expect(sent.status).toBe(201);
    const [asset] = await db.select().from(screenAssets).where(eq(screenAssets.name, "demo.mp4"));
    expect(store.objects.get(asset?.fileKey ?? "")?.bytes).toEqual(video);
    expect(asset?.fileSha256).toBe(new Bun.CryptoHasher("sha256").update(video).digest("hex"));

    // Read by its screens as `assets/demo.mp4`, a range at a time.
    const token = boardToken({ organizationId: asset?.organizationId ?? "", boardId, projectId });
    const range = await serveScreensFile(
      `http://localhost:3003/b/${token}/assets/demo.mp4`,
      "bytes=0-99",
    );
    expect(range?.status).toBe(206);
    expect(range?.body).toEqual(video.subarray(0, 100));
  });
});
