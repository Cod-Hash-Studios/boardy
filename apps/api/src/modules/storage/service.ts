import { HOUR, SECOND, secondsOf } from "@app/utils/time";
import { refuseInsideTransaction } from "../../common/transaction-scope";
import { env } from "../../config/env";
import { sqlstateOf } from "../../db/sqlstate";
import type { Grant } from "../../db/tenant";
import {
  createObjectStore,
  type ObjectStore,
  ObjectStoreError,
  type StoreFailure,
} from "../../integrations/object-storage";
import { readImage } from "./images";
import { keyFor, type ObjectKey, ownedBy, storedKeyOf, uploadKeyFor, uploadKeyOf } from "./keys";
import { findStoredRow, findUploadRow, insertStoredObject, setStoredDigest } from "./queries";
import { STORAGE_RULES, type StoragePurpose, type StorageRule } from "./rules";

/**
 * The storage door: every object a module keeps is written, read and signed here, under
 * its organization's prefix and bounded by its purpose's rule (`./rules.ts`). Only this
 * file imports `integrations/object-storage`.
 *
 * A module keeps the `StoredObject` it is answered in its own row. The bytes are never logged.
 *
 * Every object has a row in the `stored_objects` ledger, written before its upload. The
 * cleanup sweep deletes an object no `objectColumns` column names any more, once past its
 * grace (`./maintenance.ts`).
 */

/** `foreign_key`: under another organization. `upload_unknown`: another's, past its window, or never sent. */
export type StorageRefusal =
  | "used"
  | "too_large"
  | "type_refused"
  | "foreign_key"
  | "not_uploadable"
  | "upload_unknown"
  | "declared_mismatch";

export class StorageRefused extends Error {
  override name = "StorageRefused";
  readonly refusal: StorageRefusal;
  constructor(refusal: StorageRefusal) {
    super(`The object was refused: ${refusal}`);
    this.refusal = refusal;
  }
}

/** The store failed, or is not configured (`unavailable`). */
export class StorageFailed extends Error {
  override name = "StorageFailed";
  readonly failure: StoreFailure;
  constructor(failure: StoreFailure) {
    super(`The object store failed: ${failure}`);
    this.failure = failure;
  }
}

export interface StoredObject {
  key: ObjectKey;
  /** Hexadecimal. */
  sha256: string;
  mediaType: string;
  bytes: number;
}

/** Long enough to send an image on a slow link. */
export const UPLOAD_URL_SECONDS = 600;
/**
 * Counted on the database's clock. Well within the sweep's hour of grace, so the sweep
 * never deletes an upload a confirmation is reading.
 */
export const UPLOAD_CONFIRM_SECONDS = 1800;

export interface DeclaredUpload {
  bytes: number;
  mediaType: string;
  /** Hexadecimal. */
  sha256: string;
}

/**
 * From an upload in parts' start to its last part, by the database's clock: within the sweep's hour
 * of grace, so the sweep never takes an object still being sent.
 */
export const PARTS_WINDOW_SECONDS = 3000;

/** A part of an object received as a stream, past the store's least part (5 MiB). */
const PARTS_BYTES = 8 * 1024 * 1024;

/** What an upload in parts is read back by, to hash it and read its type: a bounded read at a time. */
const READ_BACK_BYTES = 8 * 1024 * 1024;

/** A vendor fetches the object once its job starts, so an hour is enough. */
export const SIGNED_URL_MAX_SECONDS = secondsOf(HOUR);

export interface StorageDeps {
  /** `null` when the deployment configured none, so each transfer fails `unavailable`. */
  store: ObjectStore | null;
  rules: Record<string, StorageRule>;
}

/** `type/subtype` of a media type, lowercase, without its parameters. */
export function mediaTypeOf(value: string): string {
  return (value.split(";")[0] ?? "").trim().toLowerCase();
}

/** From `STORAGE_*`, or no store. */
const DEFAULT_DEPS: StorageDeps = {
  store: env.storage ? createObjectStore(env.storage) : null,
  rules: STORAGE_RULES,
};

/**
 * For a test that drives a route against a stand-in, since the test environment configures
 * no store. Answers what puts the old store back.
 * @public The door's (`index.ts`).
 */
export function replaceProcessStore(store: ObjectStore | null): () => void {
  const before = DEFAULT_DEPS.store;
  DEFAULT_DEPS.store = store;
  return () => {
    DEFAULT_DEPS.store = before;
  };
}

export function createStorage(deps: StorageDeps = DEFAULT_DEPS) {
  const storeOf = (): ObjectStore => {
    if (!deps.store) throw new StorageFailed("unavailable");
    return deps.store;
  };
  const transfer = async <T>(work: (store: ObjectStore) => Promise<T>): Promise<T> => {
    const store = storeOf();
    try {
      return await work(store);
    } catch (error) {
      if (error instanceof ObjectStoreError) throw new StorageFailed(error.failure);
      throw error;
    }
  };
  const own = (grant: Grant, key: ObjectKey) => {
    if (!ownedBy(grant, key)) throw new StorageRefused("foreign_key");
  };
  const ruleOf = (purpose: StoragePurpose): StorageRule => {
    const rule = deps.rules[purpose];
    if (!rule)
      throw new Error(`The storage purpose ${purpose} has no rule (modules/storage/rules.ts).`);
    return rule;
  };
  const uploadRuleOf = (purpose: StoragePurpose): StorageRule => {
    const rule = ruleOf(purpose);
    if (!rule.uploads) throw new StorageRefused("not_uploadable");
    return rule;
  };
  /** One the store would not remove is left to the sweep. */
  const discard = async (key: ObjectKey) => {
    try {
      await transfer((store) => store.remove(key));
    } catch (error) {
      if (!(error instanceof StorageFailed)) throw error;
    }
  };
  /** Its parts deleted at once; one the store would not abort is the cleanup's. */
  const abandon = async (key: ObjectKey, upload: string) => {
    try {
      await transfer((store) => store.abortParts(key, upload));
    } catch (error) {
      if (!(error instanceof StorageFailed)) throw error;
    }
  };
  const door = {
    /**
     * Stores at a new key, refused past the rule's size or outside its types.
     * Runs outside a transaction (`common/outbound.ts`): store first, then write the row naming it.
     */
    async store(
      grant: Grant,
      purpose: StoragePurpose,
      object: { bytes: Uint8Array; mediaType: string },
    ): Promise<StoredObject> {
      const rule = deps.rules[purpose];
      if (!rule)
        throw new Error(`The storage purpose ${purpose} has no rule (modules/storage/rules.ts).`);
      const mediaType = mediaTypeOf(object.mediaType);
      if (object.bytes.byteLength > rule.maxBytes) throw new StorageRefused("too_large");
      if (!rule.mediaTypes.includes(mediaType)) throw new StorageRefused("type_refused");
      const stored: StoredObject = {
        key: keyFor(grant, purpose),
        sha256: new Bun.CryptoHasher("sha256").update(object.bytes).digest("hex"),
        mediaType,
        bytes: object.bytes.byteLength,
      };
      storeOf();
      // The ledger row commits first, so a request rolled back after the upload leaves a
      // row the sweep finds, never an untracked object.
      refuseInsideTransaction("An object's store");
      await insertStoredObject(grant, { ...stored, purpose });
      await transfer((store) => store.put(stored.key, object.bytes, mediaType));
      return stored;
    },

    /** Read whole up to the purpose's bound. */
    read(grant: Grant, purpose: StoragePurpose, key: ObjectKey): Promise<Uint8Array> {
      own(grant, key);
      const rule = deps.rules[purpose];
      if (!rule)
        throw new Error(`The storage purpose ${purpose} has no rule (modules/storage/rules.ts).`);
      return transfer((store) => store.get(key, rule.maxBytes));
    },

    /** What a vendor fetches the audio from. Signing sends no request. */
    async signedUrl(
      grant: Grant,
      object: Pick<StoredObject, "key" | "mediaType">,
      seconds: number,
    ): Promise<string> {
      own(grant, object.key);
      if (!(seconds > 0 && seconds <= SIGNED_URL_MAX_SECONDS))
        throw new Error(
          `A signed URL lives 1 to ${SIGNED_URL_MAX_SECONDS} seconds, not ${seconds}.`,
        );
      return storeOf().signedUrl(object.key, seconds, object.mediaType);
    },

    /** The bytes from `start` to `end`, both included: a video played by ranges is never read whole. */
    readRange(grant: Grant, key: ObjectKey, start: number, end: number): Promise<Uint8Array> {
      own(grant, key);
      return transfer((store) => store.getRange(key, start, end));
    },

    /**
     * The object again at a new key of `to`'s organization, copied by the store itself: a video is
     * never held in memory to be copied. Its ledger row is written first, as `store()`'s.
     */
    async copy(
      from: Grant,
      to: Grant,
      purpose: StoragePurpose,
      key: ObjectKey,
    ): Promise<StoredObject> {
      own(from, key);
      ruleOf(purpose);
      storeOf();
      const object = await findStoredRow(from, key);
      if (!object) throw new StorageFailed("not_found");
      const stored: StoredObject = { ...object, key: keyFor(to, purpose) };
      refuseInsideTransaction("An object's copy");
      await insertStoredObject(to, { ...stored, purpose });
      await transfer((store) => store.copy(key, stored.key, stored.mediaType));
      return stored;
    },

    /**
     * An upload in parts, for an object too large for one request: its ledger row, with what the
     * client declares, commits before the store begins it, so one never finished is the cleanup's,
     * which aborts it. Outside a transaction.
     */
    async startParts(
      grant: Grant,
      purpose: StoragePurpose,
      declared: DeclaredUpload,
    ): Promise<{ key: ObjectKey; upload: string }> {
      const rule = ruleOf(purpose);
      const mediaType = mediaTypeOf(declared.mediaType);
      if (declared.bytes > rule.maxBytes) throw new StorageRefused("too_large");
      if (!rule.mediaTypes.includes(mediaType)) throw new StorageRefused("type_refused");
      storeOf();
      const key = keyFor(grant, purpose);
      refuseInsideTransaction("An upload's start");
      await insertStoredObject(grant, {
        key,
        purpose,
        bytes: declared.bytes,
        sha256: declared.sha256.toLowerCase(),
        mediaType,
      });
      return { key, upload: await transfer((store) => store.startParts(key, mediaType)) };
    },

    /** A new key of the purpose, for an object a client sends later (`receive`). */
    newKey(grant: Grant, purpose: StoragePurpose): ObjectKey {
      ruleOf(purpose);
      return keyFor(grant, purpose);
    },

    /** The key an upload in parts was begun at, read back from a client; `null` for any other. */
    partsKeyOf(grant: Grant, purpose: StoragePurpose, text: string): ObjectKey | null {
      return storedKeyOf(grant, purpose, text);
    },

    /**
     * An object sent as a stream of raw bytes, at a key minted for it beforehand (`partsKeyOf`):
     * never held whole, a part of `PARTS_BYTES` at a time. Its first part's type, read by `typeOf`,
     * must be the one declared before a byte is stored; its ledger row, written then, makes the key
     * good for one object alone (`used` the second time). Past `declared.bytes`, or short of it, it is
     * refused and removed; so is one still coming past `PARTS_WINDOW_SECONDS` (`upload_unknown`),
     * before the sweep could take its parts. Outside a transaction.
     */
    async receive(
      grant: Grant,
      purpose: StoragePurpose,
      key: ObjectKey,
      body: ReadableStream<Uint8Array>,
      declared: { bytes: number; mediaType: string },
      typeOf: (head: Uint8Array) => string | null,
    ): Promise<StoredObject> {
      own(grant, key);
      const rule = ruleOf(purpose);
      const mediaType = mediaTypeOf(declared.mediaType);
      if (declared.bytes > rule.maxBytes) throw new StorageRefused("too_large");
      if (!rule.mediaTypes.includes(mediaType)) throw new StorageRefused("type_refused");
      storeOf();
      refuseInsideTransaction("An object's receipt");
      const reader = body.getReader();
      const until = Date.now() + PARTS_WINDOW_SECONDS * SECOND;
      let held: Uint8Array[] = [];
      let heldBytes = 0;
      let total = 0;
      /** The next part, `PARTS_BYTES` or what is left; `null` once the stream ended with nothing held. */
      const nextPart = async (): Promise<Uint8Array | null> => {
        while (heldBytes < PARTS_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          const late = Date.now() > until;
          if (late || total > declared.bytes) {
            await reader.cancel();
            throw new StorageRefused(late ? "upload_unknown" : "too_large");
          }
          held.push(value);
          heldBytes += value.byteLength;
        }
        if (heldBytes === 0) return null;
        const whole = new Uint8Array(heldBytes);
        let at = 0;
        for (const piece of held) {
          whole.set(piece, at);
          at += piece.byteLength;
        }
        const part = whole.subarray(0, Math.min(PARTS_BYTES, heldBytes));
        const rest = whole.subarray(part.byteLength);
        held = rest.byteLength ? [rest.slice()] : [];
        heldBytes = rest.byteLength;
        return part;
      };
      const first = await nextPart();
      if (!first || typeOf(first) !== mediaType) {
        await reader.cancel().catch(() => {});
        throw new StorageRefused("type_refused");
      }
      try {
        await insertStoredObject(grant, {
          key,
          purpose,
          bytes: declared.bytes,
          sha256: "",
          mediaType,
        });
      } catch (error) {
        await reader.cancel().catch(() => {});
        if (sqlstateOf(error) === "23505") throw new StorageRefused("used");
        throw error;
      }
      const hasher = new Bun.CryptoHasher("sha256").update(first);
      let upload: string | null = null;
      try {
        const second = await nextPart();
        if (!second) {
          if (total !== declared.bytes) throw new StorageRefused("declared_mismatch");
          await transfer((store) => store.put(key, first, mediaType));
        } else {
          const begun = await transfer((store) => store.startParts(key, mediaType));
          upload = begun;
          await transfer((store) => store.putPart(key, begun, 1, first));
          let part = 2;
          for (let next: Uint8Array | null = second; next; next = await nextPart()) {
            hasher.update(next);
            const sending = next;
            await transfer((store) => store.putPart(key, begun, part, sending));
            part++;
          }
          if (total !== declared.bytes) throw new StorageRefused("declared_mismatch");
          const parts = await transfer((store) => store.listParts(key, begun));
          await transfer((store) => store.finishParts(key, begun, parts));
        }
      } catch (error) {
        // Refused, cut by its sender or failed by the store: nothing names it, and nothing will.
        await reader.cancel().catch(() => {});
        if (upload) await abandon(key, upload);
        await discard(key);
        throw error;
      }
      const sha256 = hasher.digest("hex");
      await setStoredDigest(grant, key, { sha256, bytes: total });
      return { key, sha256, mediaType, bytes: total };
    },

    /** One part, numbered from 1; sent again, it replaces the one before. */
    async sendPart(
      grant: Grant,
      key: ObjectKey,
      upload: string,
      part: number,
      bytes: Uint8Array,
    ): Promise<void> {
      own(grant, key);
      try {
        await transfer((store) => store.putPart(key, upload, part, bytes));
      } catch (error) {
        // An upload the store no longer knows: finished, or expired.
        if (error instanceof StorageFailed && error.failure === "not_found")
          throw new StorageRefused("upload_unknown");
        throw error;
      }
    },

    /**
     * The object made whole from its parts, each of `partBytes` but the last, then read back a
     * bounded range at a time: its size, its SHA-256 and its type, read from its first bytes by
     * `typeOf`, must be those declared at its start. A refused one is removed at once.
     * Outside a transaction.
     */
    async finishParts(
      grant: Grant,
      purpose: StoragePurpose,
      key: ObjectKey,
      upload: string,
      partBytes: number,
      typeOf: (head: Uint8Array) => string | null,
    ): Promise<StoredObject> {
      own(grant, key);
      storeOf();
      const declared = await findUploadRow(grant, key, purpose, PARTS_WINDOW_SECONDS);
      if (!declared) throw new StorageRefused("upload_unknown");
      let parts: Awaited<ReturnType<ObjectStore["listParts"]>>;
      try {
        parts = await transfer((store) => store.listParts(key, upload));
      } catch (error) {
        if (error instanceof StorageFailed && error.failure === "not_found")
          throw new StorageRefused("upload_unknown");
        throw error;
      }
      const count = Math.max(1, Math.ceil(declared.bytes / partBytes));
      const whole =
        parts.length === count &&
        parts.every(
          (one, index) =>
            one.part === index + 1 &&
            one.bytes === (index === count - 1 ? declared.bytes - partBytes * index : partBytes),
        );
      if (!whole) {
        await abandon(key, upload);
        throw new StorageRefused("declared_mismatch");
      }
      await transfer((store) => store.finishParts(key, upload, parts));
      const hasher = new Bun.CryptoHasher("sha256");
      let mediaType: string | null = null;
      for (let start = 0; start < declared.bytes; start += READ_BACK_BYTES) {
        const end = Math.min(declared.bytes, start + READ_BACK_BYTES) - 1;
        const bytes = await transfer((store) => store.getRange(key, start, end));
        if (start === 0) mediaType = typeOf(bytes);
        hasher.update(bytes);
      }
      const sha256 = hasher.digest("hex");
      if (sha256 !== declared.sha256) {
        await discard(key);
        throw new StorageRefused("declared_mismatch");
      }
      if (mediaType !== declared.mediaType) {
        await discard(key);
        throw new StorageRefused("type_refused");
      }
      return { key, sha256, mediaType, bytes: declared.bytes };
    },

    /** An upload in parts no one will finish: its parts are deleted. Outside a transaction. */
    async abandonParts(grant: Grant, key: ObjectKey, upload: string): Promise<void> {
      own(grant, key);
      await abandon(key, upload);
    },

    /** An object already absent is no failure. */
    remove(grant: Grant, key: ObjectKey): Promise<void> {
      own(grant, key);
      return transfer((store) => store.remove(key));
    },

    /**
     * A presigned `PUT` for a client to send the object itself, at a new key under the
     * uploads' prefix. The store accepts only a body of the declared length and type.
     * The ledger row commits before the URL leaves, so an upload never confirmed is the
     * sweep's. Outside a transaction.
     */
    async presignUpload(
      grant: Grant,
      purpose: StoragePurpose,
      declared: DeclaredUpload,
    ): Promise<{ key: ObjectKey; url: string; mediaType: string; expiresAt: string }> {
      const rule = uploadRuleOf(purpose);
      const mediaType = mediaTypeOf(declared.mediaType);
      if (declared.bytes > rule.maxBytes) throw new StorageRefused("too_large");
      if (!rule.mediaTypes.includes(mediaType)) throw new StorageRefused("type_refused");
      const store = storeOf();
      const key = uploadKeyFor(grant, purpose);
      refuseInsideTransaction("An upload's presign");
      await insertStoredObject(grant, {
        key,
        purpose,
        bytes: declared.bytes,
        sha256: declared.sha256.toLowerCase(),
        mediaType,
      });
      // The URL binds length and type, not the bytes. So nothing names the key until
      // `confirmUpload()` has checked size, SHA-256 and type against this row. Unconfirmed
      // uploads are deleted by the sweep after an hour, and by the bucket's lifecycle rule
      // after a day.
      return {
        key,
        url: await store.presignPut(key, UPLOAD_URL_SECONDS, { bytes: declared.bytes, mediaType }),
        mediaType,
        expiresAt: new Date(Date.now() + UPLOAD_URL_SECONDS * SECOND).toISOString(),
      };
    },

    /**
     * Checks the upload against its declaration and that it is an image of the declared type,
     * then stores its bytes, metadata stripped, under a new key. The upload's URL may still be
     * valid, so the copy must sit at a key no `PUT` was signed for. Call `discardUpload()` once
     * the row naming the copy commits. A refused upload is removed at once. Outside a transaction.
     */
    async confirmUpload(
      grant: Grant,
      purpose: StoragePurpose,
      keyText: string,
    ): Promise<{ upload: ObjectKey; stored: StoredObject; width: number; height: number }> {
      const rule = uploadRuleOf(purpose);
      const key = uploadKeyOf(grant, purpose, keyText);
      if (!key) throw new StorageRefused("upload_unknown");
      storeOf();
      const declared = await findUploadRow(grant, key, purpose, UPLOAD_CONFIRM_SECONDS);
      if (!declared) throw new StorageRefused("upload_unknown");
      let bytes: Uint8Array;
      try {
        bytes = await transfer((store) => store.get(key, rule.maxBytes));
      } catch (error) {
        if (!(error instanceof StorageFailed)) throw error;
        if (error.failure === "not_found") throw new StorageRefused("upload_unknown");
        if (error.failure !== "oversized") throw error;
        await discard(key);
        throw new StorageRefused("too_large");
      }
      const refuse = async (refusal: StorageRefusal): Promise<never> => {
        await discard(key);
        throw new StorageRefused(refusal);
      };
      const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
      if (bytes.byteLength !== declared.bytes || sha256 !== declared.sha256)
        return refuse("declared_mismatch");
      const image = readImage(bytes);
      if (!image || image.mediaType !== declared.mediaType) return refuse("type_refused");
      const stored = await door.store(grant, purpose, {
        bytes: image.bytes,
        mediaType: image.mediaType,
      });
      return { upload: key, stored, width: image.width, height: image.height };
    },

    /**
     * Call once the row naming the copy committed: a request that failed before can confirm
     * the upload again, and its copy is left to the sweep.
     */
    async discardUpload(grant: Grant, key: ObjectKey): Promise<void> {
      own(grant, key);
      await discard(key);
    },
  };
  return door;
}

export type Storage = ReturnType<typeof createStorage>;

/** @public The door's (`index.ts`). */
export const storage: Storage = createStorage();
