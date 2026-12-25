import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { createObjectStore, ObjectStoreError } from "../../../src/integrations/object-storage";
import { startStorageStandIn } from "../../helpers/storage-stand-in";

/** The stand-in checks each presigned URL's SigV4 signature and expiry as S3 does. */
const standIn = startStorageStandIn();
afterAll(() => standIn.stop());
beforeEach(() => standIn.reset());

const store = () => createObjectStore(standIn.config);
const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "stored",
    (error) => (error instanceof ObjectStoreError ? error.failure : String(error)),
  );

describe("the object store", () => {
  it("writes, reads, signs and deletes an object, each a URL the store's credentials sign", async () => {
    await store().put("org/probe.recording/a", bytes, "audio/wav");
    expect(standIn.objects.get("org/probe.recording/a")?.mediaType).toBe("audio/wav");
    expect(await store().get("org/probe.recording/a", 1024)).toEqual(bytes);
    const response = await fetch(await store().signedUrl("org/probe.recording/a", 60, "audio/wav"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    await store().remove("org/probe.recording/a");
    expect(standIn.objects.has("org/probe.recording/a")).toBe(false);
  });

  it("is refused under credentials the store does not hold", async () => {
    const forged = createObjectStore({ ...standIn.config, secretAccessKey: "another-secret" });
    expect(await failureOf(forged.put("org/x", bytes, "audio/wav"))).toBe("refused");
    const other = createObjectStore({ ...standIn.config, accessKeyId: "another-key" });
    expect(await failureOf(other.get("org/x", 1024))).toBe("refused");
    expect(standIn.objects.size).toBe(0);
  });

  it("answers an absent object not_found, a larger one than the read's bound oversized", async () => {
    // The refusal is read before the bound, so a long error body is still a 404.
    expect(await failureOf(store().get("org/absent", 16))).toBe("not_found");
    await store().put("org/big", new Uint8Array(4096), "audio/wav");
    expect(await failureOf(store().get("org/big", 1024))).toBe("oversized");
  });

  it("answers an outage unavailable, and deletes an absent object as deleted", async () => {
    standIn.script({ kind: "status", status: 503 });
    expect(await failureOf(store().put("org/x", bytes, "audio/wav"))).toBe("unavailable");
    await store().remove("org/never-written");
    expect(standIn.requests.at(-1)?.method).toBe("DELETE");
  });

  it("refuses a PUT of another length or type than the presign's", async () => {
    const key = "org/probe.photo/uploads/a b/c";
    const url = await store().presignPut(key, 600, { bytes: 1024, mediaType: "image/png" });
    expect(new URL(url).searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;content-type;host",
    );
    const send = (bytes: number, type: string) =>
      fetch(url, { method: "PUT", body: new Uint8Array(bytes), headers: { "Content-Type": type } });
    expect((await send(4096, "text/html")).status).toBe(403);
    expect((await send(1024, "text/html")).status).toBe(403);
    expect((await send(1023, "image/png")).status).toBe(403);
    expect(standIn.objects.has(key)).toBe(false);
    // Any case: the canonical request lowercases the header name.
    expect((await send(1024, "image/png")).status).toBe(200);
    expect(standIn.objects.get(key)?.bytes).toHaveLength(1024);
    expect(standIn.objects.get(key)?.mediaType).toBe("image/png");
  });

  it("signs the host alone on a transfer of its own, and a key S3 would encode", async () => {
    const key = "org/probe.recording/a b+(c)";
    await store().put(key, bytes, "audio/wav");
    expect(standIn.requests.at(-1)?.signedHeaders).toBe("host");
    expect(await store().get(key, 1024)).toEqual(bytes);
  });

  it("signs a URL that stops reading once its lifetime passed", async () => {
    await store().put("org/a", bytes, "audio/wav");
    const url = new URL(await store().signedUrl("org/a", 60, "audio/wav"));
    // The signature covers the lifetime, so stretching it by hand is refused.
    url.searchParams.set("X-Amz-Expires", "604800");
    expect((await fetch(url)).status).toBe(403);
    url.searchParams.set("X-Amz-Expires", "60");
    url.searchParams.set("X-Amz-Date", "20000101T000000Z");
    expect((await fetch(url)).status).toBe(403);
  });
});

describe("the uploads in parts still open", () => {
  it("are read page after page, each with its key and when it began", async () => {
    const paged = startStorageStandIn({ uploadsAPage: 2 });
    try {
      const open = createObjectStore(paged.config);
      const begun: string[] = [];
      // Two at one key, which a page may end between.
      for (const key of ["org/a", "org/b", "org/b", "org/b", "org/c"])
        begun.push(await open.startParts(key, "video/mp4"));
      const listed = await open.openUploads();
      expect(listed.map(({ key }) => key)).toEqual(["org/a", "org/b", "org/b", "org/b", "org/c"]);
      expect(listed.map(({ upload }) => upload).sort()).toEqual(begun.sort());
      for (const { begunAt } of listed)
        expect(Math.abs(Date.now() - begunAt.getTime())).toBeLessThan(10_000);
    } finally {
      await paged.stop();
    }
  });
});
