import { afterAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { sql } from "drizzle-orm";
import { AppError } from "../../../src/common/errors";
import { log } from "../../../src/common/logger";
import { storedObjects } from "../../../src/db/schema";
import { createObjectStore } from "../../../src/integrations/object-storage";
import {
  answeredAsTheApi,
  createStorage,
  StorageFailed,
  StorageRefused,
} from "../../../src/modules/storage";
import { storageProblems } from "../../../src/modules/storage/boot";
import { UPLOAD_PREFIX } from "../../../src/modules/storage/keys";
import {
  abandonUploads,
  refusedUploads,
  sweepObjects,
} from "../../../src/modules/storage/maintenance";
import type { StoragePurpose, StorageRule } from "../../../src/modules/storage/rules";
import { db, resetDb } from "../../helpers/db";
import { grantTo } from "../../helpers/factories";
import { jpegImage } from "../../helpers/image-fixtures";
import { startStorageStandIn } from "../../helpers/storage-stand-in";

const standIn = startStorageStandIn();
afterAll(() => standIn.stop());
beforeEach(async () => {
  await resetDb();
  standIn.reset();
});

const ORG_A = "0b6d2c9e-4b1f-4c1e-9a7e-1d2f3a4b5c6d";
const ORG_B = "7f3e2d1c-0b9a-4e8d-8c7b-6a5f4e3d2c1b";
/** A purpose of the tests' own, apart from any module's. */
const PROBE = "probe.recording" as StoragePurpose;
/** A purpose a client uploads to, apart from any module's. */
const PHOTO = "probe.photo" as StoragePurpose;
const RULES: Record<string, StorageRule> = {
  [PROBE]: { maxBytes: 1024, mediaTypes: ["audio/wav", "audio/mpeg"] },
  [PHOTO]: { maxBytes: 4096, mediaTypes: ["image/jpeg", "image/png"], uploads: true },
};
const photo = jpegImage({ width: 8, height: 6, exif: true, xmp: true });
const door = () => createStorage({ store: createObjectStore(standIn.config), rules: RULES });
const audio = { bytes: new Uint8Array([1, 2, 3, 4]), mediaType: "audio/WAV; codec=1" };
const refusalOf = (work: () => unknown) => {
  try {
    const result = work();
    return result instanceof Promise
      ? result.then(
          () => "done",
          (error) => (error instanceof StorageRefused ? error.refusal : String(error)),
        )
      : "done";
  } catch (error) {
    return error instanceof StorageRefused ? error.refusal : String(error);
  }
};

describe("the storage door", () => {
  it("stores an object under its organization's prefix, with its hash, type and size", async () => {
    const stored = await door().store(grantTo(ORG_A), PROBE, audio);
    expect(stored.key).toStartWith(`${ORG_A}/probe.recording/`);
    expect(stored.mediaType).toBe("audio/wav");
    expect(stored.bytes).toBe(4);
    expect(stored.sha256).toBe(new Bun.CryptoHasher("sha256").update(audio.bytes).digest("hex"));
    expect(standIn.objects.get(stored.key)?.mediaType).toBe("audio/wav");
    expect(await door().read(grantTo(ORG_A), PROBE, stored.key)).toEqual(audio.bytes);
  });

  it("writes its ledger row before the upload, which a failed upload leaves for the sweep", async () => {
    const stored = await door().store(grantTo(ORG_A), PROBE, audio);
    expect(await db.select().from(storedObjects)).toMatchObject([
      { key: stored.key, organizationId: ORG_A, purpose: PROBE, bytes: 4, sha256: stored.sha256 },
    ]);
    standIn.script({ kind: "status", status: 503 });
    const failure = await door()
      .store(grantTo(ORG_A), PROBE, audio)
      .then(
        () => "stored",
        (error) => (error instanceof StorageFailed ? error.failure : String(error)),
      );
    expect(failure).toBe("unavailable");
    // Its row stands, its object absent: the sweep deletes both once past the grace.
    expect(await db.select().from(storedObjects)).toHaveLength(2);
    expect(standIn.objects.size).toBe(1);
  });

  it("refuses an object past its purpose's size or outside its types, before any byte leaves", async () => {
    const tooLarge = new Uint8Array(1025);
    expect(
      await refusalOf(() =>
        door().store(grantTo(ORG_A), PROBE, {
          bytes: tooLarge,
          mediaType: "audio/wav",
        }),
      ),
    ).toBe("too_large");
    expect(
      await refusalOf(() =>
        door().store(grantTo(ORG_A), PROBE, { ...audio, mediaType: "text/html" }),
      ),
    ).toBe("type_refused");
    expect(standIn.requests).toEqual([]);
  });

  it("reads, signs and deletes another organization's key for no grant but its own", async () => {
    const stored = await door().store(grantTo(ORG_A), PROBE, audio);
    const other = grantTo(ORG_B);
    expect(await refusalOf(() => door().read(other, PROBE, stored.key))).toBe("foreign_key");
    expect(await refusalOf(() => door().signedUrl(other, stored, 60))).toBe("foreign_key");
    expect(await refusalOf(() => door().remove(other, stored.key))).toBe("foreign_key");
    expect(standIn.objects.has(stored.key)).toBe(true);
    const url = await door().signedUrl(grantTo(ORG_A), stored, 60);
    expect((await fetch(url)).status).toBe(200);
    // The origin the public configuration names for the web's CSP.
    expect(new URL(url).origin).toBe(new URL(standIn.config.endpoint).origin);
  });

  it("fails every transfer unavailable without a store", async () => {
    const none = createStorage({ store: null, rules: RULES });
    const failure = await none.store(grantTo(ORG_A), PROBE, audio).then(
      () => "stored",
      (error) => (error instanceof StorageFailed ? error.failure : String(error)),
    );
    expect(failure).toBe("unavailable");
    expect(await db.select().from(storedObjects)).toEqual([]);
  });

  it("refuses production's boot without a store only for a required purpose", () => {
    const inputs = { configured: false, production: true, loopbackOnly: false };
    const optional = storageProblems({
      ...inputs,
      rules: { "a.b": { maxBytes: 1, mediaTypes: ["x/y"] } },
    });
    expect(optional.refused).toEqual([]);
    expect(optional.warned).toHaveLength(1);
    const required = storageProblems({
      ...inputs,
      rules: { "a.b": { maxBytes: 1, mediaTypes: ["x/y"], required: true } },
    });
    expect(required.refused).toHaveLength(1);
    expect(storageProblems({ ...inputs, configured: true, rules: RULES })).toEqual({
      refused: [],
      warned: [],
    });
  });
});

/** The confirmation keeps a stripped copy under a key no `PUT` was ever signed for. */
describe("a client's upload through the storage door", () => {
  const declared = (bytes: Uint8Array = photo, mediaType = "image/jpeg") => ({
    bytes: bytes.byteLength,
    mediaType,
    sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
  });
  const send = (url: string, bytes: Uint8Array, mediaType = "image/jpeg") =>
    fetch(url, {
      method: "PUT",
      body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
      headers: { "content-type": mediaType },
    });

  it("presigns a PUT under the uploads' prefix, then keeps a stripped copy elsewhere", async () => {
    const upload = await door().presignUpload(grantTo(ORG_A), PHOTO, declared());
    expect(upload.key).toStartWith(`${UPLOAD_PREFIX}${ORG_A}/probe.photo/`);
    expect((await send(upload.url, photo)).status).toBe(200);
    const confirmed = await door().confirmUpload(grantTo(ORG_A), PHOTO, upload.key);
    expect(confirmed.stored.key).toStartWith(`${ORG_A}/probe.photo/`);
    expect(confirmed).toMatchObject({ width: 8, height: 6 });
    expect(confirmed.stored.mediaType).toBe("image/jpeg");
    const kept = standIn.objects.get(confirmed.stored.key)?.bytes ?? new Uint8Array();
    expect(kept).toEqual(jpegImage({ width: 8, height: 6 }));
    expect(confirmed.stored.sha256).toBe(declared(kept).sha256);
    // Kept until the caller's row commits, then removed; its URL can write
    // only a key nothing names.
    expect(confirmed.upload).toBe(upload.key);
    expect(standIn.objects.has(upload.key)).toBe(true);
    await door().discardUpload(grantTo(ORG_A), confirmed.upload);
    expect(standIn.objects.has(upload.key)).toBe(false);
  });

  it("refuses a purpose clients do not upload to, by both primitives", async () => {
    expect(
      await refusalOf(() =>
        door().presignUpload(grantTo(ORG_A), PROBE, declared(audio.bytes, "audio/wav")),
      ),
    ).toBe("not_uploadable");
    const stored = await door().store(grantTo(ORG_A), PROBE, audio);
    expect(await refusalOf(() => door().confirmUpload(grantTo(ORG_A), PROBE, stored.key))).toBe(
      "not_uploadable",
    );
  });

  it("answers a purpose clients do not upload to as the fault of the code it is, never a client's 404", async () => {
    const answered = await answeredAsTheApi(() =>
      door().presignUpload(grantTo(ORG_A), PROBE, declared(audio.bytes, "audio/wav")),
    ).then(
      () => "done",
      (error) => (error instanceof AppError ? error.code : String(error)),
    );
    expect(answered).toBe("StorageRefused: The object was refused: not_uploadable");
  });

  it("answers each refusal of the door as the API does, and a store down 503", async () => {
    const codeOf = (error: unknown) =>
      answeredAsTheApi(() => Promise.reject(error)).then(
        () => "done",
        (answered) => (answered instanceof AppError ? answered.code : String(answered)),
      );
    expect(
      await Promise.all(
        [
          new StorageRefused("too_large"),
          new StorageRefused("type_refused"),
          new StorageRefused("declared_mismatch"),
          new StorageRefused("foreign_key"),
          new StorageFailed("unavailable"),
        ].map(codeOf),
      ),
    ).toEqual([
      "PAYLOAD_TOO_LARGE",
      "UNSUPPORTED_MEDIA_TYPE",
      "UNSUPPORTED_MEDIA_TYPE",
      "UPLOAD_NOT_FOUND",
      "SERVICE_UNAVAILABLE",
    ]);
  });

  it("refuses a declared size past the bound or a type outside the list before signing", async () => {
    expect(
      await refusalOf(() =>
        door().presignUpload(grantTo(ORG_A), PHOTO, { ...declared(), bytes: 4097 }),
      ),
    ).toBe("too_large");
    expect(
      await refusalOf(() =>
        door().presignUpload(grantTo(ORG_A), PHOTO, { ...declared(), mediaType: "image/svg+xml" }),
      ),
    ).toBe("type_refused");
    expect(await db.select().from(storedObjects)).toEqual([]);
  });

  it("confirms no key of another organization's, nor an object the door stored itself", async () => {
    const upload = await door().presignUpload(grantTo(ORG_B), PHOTO, declared());
    await send(upload.url, photo);
    expect(await refusalOf(() => door().confirmUpload(grantTo(ORG_A), PHOTO, upload.key))).toBe(
      "upload_unknown",
    );
    const stored = await door().store(grantTo(ORG_A), PHOTO, {
      bytes: photo,
      mediaType: "image/jpeg",
    });
    expect(await refusalOf(() => door().confirmUpload(grantTo(ORG_A), PHOTO, stored.key))).toBe(
      "upload_unknown",
    );
    expect(standIn.objects.has(upload.key)).toBe(true);
  });

  it("refuses an upload never sent, sent too large, unlike its declaration, or no image, and removes it", async () => {
    const never = await door().presignUpload(grantTo(ORG_A), PHOTO, declared());
    expect(await refusalOf(() => door().confirmUpload(grantTo(ORG_A), PHOTO, never.key))).toBe(
      "upload_unknown",
    );

    const large = await door().presignUpload(grantTo(ORG_A), PHOTO, declared());
    // The store refuses another length. One that ignored the header is caught by the confirmation.
    expect((await send(large.url, new Uint8Array(5000))).status).toBe(403);
    standIn.objects.set(large.key, { bytes: new Uint8Array(5000), mediaType: "image/jpeg" });
    expect(await refusalOf(() => door().confirmUpload(grantTo(ORG_A), PHOTO, large.key))).toBe(
      "too_large",
    );
    expect(standIn.objects.has(large.key)).toBe(false);

    const other = await door().presignUpload(grantTo(ORG_A), PHOTO, declared());
    // The store binds length and type, not the bytes themselves.
    const unlike = photo.slice();
    unlike[unlike.length - 3] = (unlike[unlike.length - 3] ?? 0) ^ 0xff;
    expect((await send(other.url, unlike)).status).toBe(200);
    expect(await refusalOf(() => door().confirmUpload(grantTo(ORG_A), PHOTO, other.key))).toBe(
      "declared_mismatch",
    );
    expect(standIn.objects.has(other.key)).toBe(false);

    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const lie = await door().presignUpload(grantTo(ORG_A), PHOTO, declared(html));
    await send(lie.url, html);
    expect(await refusalOf(() => door().confirmUpload(grantTo(ORG_A), PHOTO, lie.key))).toBe(
      "type_refused",
    );
    expect(standIn.objects.has(lie.key)).toBe(false);

    // A PNG's bytes behind a declared JPEG.
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const swapped = await door().presignUpload(grantTo(ORG_A), PHOTO, declared(png));
    await send(swapped.url, png);
    expect(await refusalOf(() => door().confirmUpload(grantTo(ORG_A), PHOTO, swapped.key))).toBe(
      "type_refused",
    );
  });

  it("refuses an upload past its window, which the sweep's grace outlasts", async () => {
    const upload = await door().presignUpload(grantTo(ORG_A), PHOTO, declared());
    await send(upload.url, photo);
    await db.execute(sql`update stored_objects set stored_at = stored_at - interval '31 minutes'`);
    expect(await refusalOf(() => door().confirmUpload(grantTo(ORG_A), PHOTO, upload.key))).toBe(
      "upload_unknown",
    );
  });

  it("keeps, for a later sweep, an object its store refuses to delete, counting the attempt", async () => {
    const upload = await door().presignUpload(grantTo(ORG_A), PHOTO, declared());
    await send(upload.url, photo);
    await db.execute(sql`update stored_objects set stored_at = stored_at - interval '2 hours'`);
    standIn.script({ kind: "status", status: 503 });
    expect(await sweepObjects({ store: createObjectStore(standIn.config) })).toBe(0);
    expect(standIn.objects.has(upload.key)).toBe(true);
    expect(await db.select({ attempts: storedObjects.sweepAttempts }).from(storedObjects)).toEqual([
      { attempts: 1 },
    ]);
  });

  it("leaves to the sweep an upload never confirmed, and its own copy once nothing names it", async () => {
    const upload = await door().presignUpload(grantTo(ORG_A), PHOTO, declared());
    await send(upload.url, photo);
    await db.execute(sql`update stored_objects set stored_at = stored_at - interval '2 hours'`);
    expect(await sweepObjects({ store: createObjectStore(standIn.config) })).toBe(1);
    expect(standIn.objects.has(upload.key)).toBe(false);
    expect(await db.select().from(storedObjects)).toEqual([]);
  });
});

describe("the uploads in parts never finished", () => {
  /** An upload begun `minutes` ago with one part sent. */
  const begin = async (minutes = 0) => {
    const { key, upload } = await door().startParts(grantTo(ORG_A), PHOTO, {
      bytes: photo.byteLength,
      mediaType: "image/jpeg",
      sha256: new Bun.CryptoHasher("sha256").update(photo).digest("hex"),
    });
    await door().sendPart(grantTo(ORG_A), key, upload, 1, photo);
    standIn.uploads.get(upload)?.begunAt.setTime(Date.now() - minutes * 60_000);
    return upload;
  };
  const abandon = () => abandonUploads(createObjectStore(standIn.config), RULES);
  /** What the cleanup says over its runs, as a log's lines. */
  const said = async (work: () => Promise<void>) => {
    const warn = spyOn(log, "warn").mockImplementation(() => {});
    refusedUploads.warned = false;
    try {
      await work();
      return warn.mock.calls.map((line) => JSON.stringify(line));
    } finally {
      refusedUploads.warned = false;
      warn.mockRestore();
    }
  };

  it("are abandoned with their parts past the grace, one under way or another's kept", async () => {
    const late = await begin(61);
    const underWay = await begin(59);
    // Whose row the sweep already took, while the store refused to list them.
    await begin(24 * 60);
    await db.delete(storedObjects);
    // Another tool's, in the same bucket: a backup sent for hours, keys near ours.
    const foreign: string[] = [];
    for (const key of [
      "backups/db.dump",
      `${ORG_A}/backups/${crypto.randomUUID()}`,
      `${ORG_A}/${PHOTO}/${crypto.randomUUID().toUpperCase()}`,
      `${ORG_A}/${PHOTO}/${crypto.randomUUID()}/part`,
      `${ORG_A}/${PHOTO}/2f1a7c10-9b1e-11ef-8d5a-325096b39f47`,
    ]) {
      const upload = await createObjectStore(standIn.config).startParts(key, "x/y");
      standIn.uploads.get(upload)?.begunAt.setTime(0);
      foreign.push(upload);
    }
    expect(standIn.uploads.has(late)).toBe(true);
    expect(await abandon()).toBe(2);
    expect([...standIn.uploads.keys()].sort()).toEqual([underWay, ...foreign].sort());
    expect(await abandon()).toBe(0);
  });

  it("stay where the store refuses the right, said once and by its name", async () => {
    await begin(61);
    const listed = { kind: "none" } as const;
    const refused = { kind: "status", status: 403 } as const;
    const lines = await said(async () => {
      // The list, then the abort alone: either right may be the one missing.
      standIn.script(refused);
      expect(await abandon()).toBe(0);
      standIn.script(listed, refused);
      expect(await abandon()).toBe(0);
      // The right given, the next run abandons them; withdrawn since, it is said again.
      expect(await abandon()).toBe(1);
      standIn.script(refused);
      expect(await abandon()).toBe(0);
    });
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toContain("s3:ListBucketMultipartUploads");
      expect(line).toContain("s3:AbortMultipartUpload");
    }
  });

  it("wait for the next run through a failure, which keeps none of the others", async () => {
    await begin(61);
    await begin(61);
    await begin(61);
    const lines = await said(async () => {
      standIn.script({ kind: "none" }, { kind: "status", status: 503 });
      expect(await abandon()).toBe(2);
      standIn.script({ kind: "status", status: 503 });
      expect(await abandon()).toBe(0);
    });
    expect(lines).toHaveLength(2);
    expect(await abandon()).toBe(1);
  });

  it("cost the sweep nothing: an object deleted is one request", async () => {
    for (let index = 0; index < 3; index += 1) await door().store(grantTo(ORG_A), PROBE, audio);
    await db.execute(sql`update stored_objects set stored_at = stored_at - interval '2 hours'`);
    standIn.requests.length = 0;
    expect(await sweepObjects({ store: createObjectStore(standIn.config) })).toBe(3);
    expect(standIn.requests.map(({ method }) => method)).toEqual(["DELETE", "DELETE", "DELETE"]);
  });
});
