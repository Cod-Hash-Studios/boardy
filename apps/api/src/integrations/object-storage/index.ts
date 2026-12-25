import { SECOND } from "@app/utils/time";
import { AwsV4Signer } from "aws4fetch";
import { fetchWithin, OversizedAnswer, readAtMost, UnansweredError } from "../../common/outbound";

/**
 * An S3-compatible object store through URLs presigned by `aws4fetch`. Bun's own S3 client signs
 * only the host, not the headers, so it is banned (Biome's `s3-door`).
 *
 * Only `modules/storage` imports this, and it prefixes every key with the tenant. A failure leaves
 * as a `STORE_FAILURES` value, never the store's body.
 */

export interface ObjectStoreConfig {
  /** For example `https://s3.<region>.amazonaws.com`, or MinIO's. */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

/** `refused` is any 4xx but 404: a key, a signature or a policy. */
export const STORE_FAILURES = [
  "unavailable",
  "timeout",
  "refused",
  "not_found",
  "oversized",
] as const;
export type StoreFailure = (typeof STORE_FAILURES)[number];

export class ObjectStoreError extends Error {
  override name = "ObjectStoreError";
  readonly failure: StoreFailure;
  constructor(failure: StoreFailure) {
    super(`The object store failed: ${failure}`);
    this.failure = failure;
  }
}

/** A bounded object at a slow link's pace. */
const TRANSFER_DEADLINE_MS = 120 * SECOND;
/** A list, a beginning or an end of an upload in parts: a short answer. */
const CONTROL_DEADLINE_MS = 30 * SECOND;
const DELETE_DEADLINE_MS = 10 * SECOND;
/** Of a thousand uploads each, as S3 lists them: what is past them is read once these are gone. */
const OPEN_UPLOADS_PAGES = 10;
/** Long enough to start the transfer. */
const TRANSFER_URL_SECONDS = 60;

/** The length and type a client's upload must send as given. */
export interface SignedUpload {
  bytes: number;
  mediaType: string;
}

export interface ObjectStore {
  put: (key: string, bytes: Uint8Array, mediaType: string) => Promise<void>;
  get: (key: string, maxBytes: number) => Promise<Uint8Array>;
  /**
   * The signature covers `content-length` and `content-type`, so the store refuses (403) a body of
   * another length or type.
   */
  presignPut: (key: string, seconds: number, object: SignedUpload) => Promise<string>;
  /** What a vendor fetches. The answer is typed `mediaType`. */
  signedUrl: (key: string, seconds: number, mediaType: string) => Promise<string>;
  /** An absent key counts as deleted. */
  remove: (key: string) => Promise<void>;
  /** The bytes from `start` to `end`, both included. */
  getRange: (key: string, start: number, end: number) => Promise<Uint8Array>;
  /** A copy made by the store itself, no byte through us. */
  copy: (from: string, to: string, mediaType: string) => Promise<void>;
  /** An upload in parts (S3's multipart) begun at the key; answers its id. */
  startParts: (key: string, mediaType: string) => Promise<string>;
  putPart: (key: string, upload: string, part: number, bytes: Uint8Array) => Promise<void>;
  /** The parts the store holds, in order, each with its size. */
  listParts: (key: string, upload: string) => Promise<StoredPart[]>;
  /** The object made whole from the parts named. */
  finishParts: (key: string, upload: string, parts: readonly StoredPart[]) => Promise<void>;
  /** The parts sent are deleted with it, which `remove` never does; one already gone is no failure. */
  abortParts: (key: string, upload: string) => Promise<void>;
  /**
   * The uploads in parts neither finished nor aborted, of the whole bucket: MinIO lists by an exact
   * key or not at all. It names only those begun since it started, and deletes each after a day.
   */
  openUploads: () => Promise<OpenUpload[]>;
}

export interface OpenUpload {
  key: string;
  upload: string;
  /** By the store's clock. */
  begunAt: Date;
}

export interface StoredPart {
  part: number;
  etag: string;
  bytes: number;
}

/** The text of each `<tag>` in an XML answer, entities of quotes undone: S3's answers are flat. */
function xmlValues(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))].map((match) =>
    (match[1] ?? "").replaceAll("&quot;", '"').replaceAll("&#34;", '"').replaceAll("&amp;", "&"),
  );
}

/** A store's answer to a part's list, its parts in order. */
export function partsOf(xml: string): StoredPart[] {
  return [...xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)]
    .map((match) => {
      const body = match[1] ?? "";
      return {
        part: Number(xmlValues(body, "PartNumber")[0]),
        etag: xmlValues(body, "ETag")[0] ?? "",
        bytes: Number(xmlValues(body, "Size")[0]),
      };
    })
    .sort((a, b) => a.part - b.part);
}

const escapeXml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Rethrows anything but a network or size failure, since that is a bug in the code. */
function storeErrorOf(error: unknown): ObjectStoreError {
  if (error instanceof OversizedAnswer) return new ObjectStoreError("oversized");
  if (error instanceof UnansweredError)
    return new ObjectStoreError(error.reason === "network" ? "unavailable" : "timeout");
  throw error;
}

function failureOfStatus(status: number): StoreFailure {
  if (status === 404) return "not_found";
  // A 501 is a call this store never takes: asked again, it answers the same.
  if (status >= 500 && status !== 501) return "unavailable";
  return "refused";
}

/** RFC 3986's encoding of one path segment, as SigV4 canonicalizes it. */
const segment = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

interface Bound {
  headers?: Record<string, string>;
  query?: Record<string, string>;
}

export function createObjectStore(config: ObjectStoreConfig): ObjectStore {
  /**
   * Path-style, which S3, MinIO and R2 all serve. `allHeaders` is needed, or aws4fetch leaves the
   * bound headers unsigned.
   */
  const presign = async (
    method: string,
    key: string,
    seconds: number,
    bound: Bound = {},
  ): Promise<string> => {
    const url = new URL(config.endpoint);
    url.pathname = `${url.pathname.replace(/\/$/, "")}/${[config.bucket, ...key.split("/")]
      .map(segment)
      .join("/")}`;
    for (const [name, value] of Object.entries(bound.query ?? {}))
      url.searchParams.set(name, value);
    url.searchParams.set("X-Amz-Expires", String(seconds));
    const signed = await new AwsV4Signer({
      method,
      url: url.toString(),
      headers: bound.headers ?? {},
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      service: "s3",
      region: config.region,
      signQuery: true,
      allHeaders: true,
    }).sign();
    return signed.url.toString();
  };
  const send = async (
    url: string,
    timeoutMs: number,
    init: RequestInit,
    maxBytes?: number,
  ): Promise<Response> => {
    let response: Response;
    try {
      response =
        maxBytes === undefined
          ? await fetchWithin(timeoutMs, url, init)
          : // A refusal's body is the store's, not the object, so the status is read first.
            await fetchWithin(timeoutMs, url, init, (answer) =>
              answer.ok ? readAtMost(maxBytes)(answer) : answer,
            );
    } catch (error) {
      throw storeErrorOf(error);
    }
    if (!response.ok) {
      // The store's body may quote the request, so it is drained, never kept.
      await response.body?.cancel();
      throw new ObjectStoreError(failureOfStatus(response.status));
    }
    return response;
  };
  /** An object, or an upload in parts, deleted: one the store does not know counts as such. */
  const deleted = async (key: string, query: Record<string, string> = {}): Promise<void> => {
    const url = await presign("DELETE", key, TRANSFER_URL_SECONDS, { query });
    try {
      const response = await send(url, DELETE_DEADLINE_MS, { method: "DELETE" });
      await response.body?.cancel();
    } catch (error) {
      if (error instanceof ObjectStoreError && error.failure === "not_found") return;
      throw error;
    }
  };
  return {
    async put(key, bytes, mediaType) {
      const url = await presign("PUT", key, TRANSFER_URL_SECONDS);
      const response = await send(url, TRANSFER_DEADLINE_MS, {
        method: "PUT",
        body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
        headers: { "content-type": mediaType },
      });
      await response.body?.cancel();
    },
    async get(key, maxBytes) {
      const url = await presign("GET", key, TRANSFER_URL_SECONDS);
      const response = await send(url, TRANSFER_DEADLINE_MS, { method: "GET" }, maxBytes);
      try {
        return new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        throw storeErrorOf(error);
      }
    },
    presignPut: (key, seconds, object) =>
      presign("PUT", key, seconds, {
        headers: { "content-length": String(object.bytes), "content-type": object.mediaType },
      }),
    signedUrl: (key, seconds, mediaType) =>
      presign("GET", key, seconds, { query: { "response-content-type": mediaType } }),
    async getRange(key, start, end) {
      const url = await presign("GET", key, TRANSFER_URL_SECONDS);
      const response = await send(
        url,
        TRANSFER_DEADLINE_MS,
        { method: "GET", headers: { range: `bytes=${start}-${end}` } },
        end - start + 1,
      );
      try {
        return new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        throw storeErrorOf(error);
      }
    },
    async copy(from, to, mediaType) {
      const source = `/${[config.bucket, ...from.split("/")].map(segment).join("/")}`;
      const url = await presign("PUT", to, TRANSFER_URL_SECONDS, {
        headers: { "x-amz-copy-source": source, "content-type": mediaType },
      });
      const response = await send(url, TRANSFER_DEADLINE_MS, {
        method: "PUT",
        headers: { "x-amz-copy-source": source, "content-type": mediaType },
      });
      // S3 may answer a copy that failed late with a 200 holding an error.
      if ((await response.text()).includes("<Error>")) throw new ObjectStoreError("refused");
    },
    async startParts(key, mediaType) {
      const url = await presign("POST", key, TRANSFER_URL_SECONDS, {
        headers: { "content-type": mediaType },
        query: { uploads: "" },
      });
      const response = await send(url, CONTROL_DEADLINE_MS, {
        method: "POST",
        headers: { "content-type": mediaType },
      });
      const upload = xmlValues(await response.text(), "UploadId")[0];
      if (!upload) throw new ObjectStoreError("refused");
      return upload;
    },
    async putPart(key, upload, part, bytes) {
      const url = await presign("PUT", key, TRANSFER_URL_SECONDS, {
        query: { partNumber: String(part), uploadId: upload },
      });
      const response = await send(url, TRANSFER_DEADLINE_MS, {
        method: "PUT",
        body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
      });
      await response.body?.cancel();
    },
    async listParts(key, upload) {
      const url = await presign("GET", key, TRANSFER_URL_SECONDS, { query: { uploadId: upload } });
      const response = await send(url, CONTROL_DEADLINE_MS, { method: "GET" });
      return partsOf(await response.text());
    },
    async finishParts(key, upload, parts) {
      const url = await presign("POST", key, TRANSFER_URL_SECONDS, {
        query: { uploadId: upload },
      });
      const body = `<CompleteMultipartUpload>${parts
        .map(
          (one) =>
            `<Part><PartNumber>${one.part}</PartNumber><ETag>${escapeXml(one.etag)}</ETag></Part>`,
        )
        .join("")}</CompleteMultipartUpload>`;
      const response = await send(url, TRANSFER_DEADLINE_MS, {
        method: "POST",
        body,
        headers: { "content-type": "application/xml" },
      });
      // S3 answers an assembly that failed late with a 200 holding an error.
      if ((await response.text()).includes("<Error>")) throw new ObjectStoreError("refused");
    },
    remove: (key) => deleted(key),
    abortParts: (key, upload) => deleted(key, { uploadId: upload }),
    async openUploads() {
      const open: OpenUpload[] = [];
      let after: Record<string, string> = {};
      for (let page = 0; page < OPEN_UPLOADS_PAGES; page++) {
        const url = await presign("GET", "", TRANSFER_URL_SECONDS, {
          query: { uploads: "", ...after },
        });
        const response = await send(url, CONTROL_DEADLINE_MS, { method: "GET" });
        const xml = await response.text();
        for (const [, upload = ""] of xml.matchAll(/<Upload>([\s\S]*?)<\/Upload>/g))
          open.push({
            key: xmlValues(upload, "Key")[0] ?? "",
            upload: xmlValues(upload, "UploadId")[0] ?? "",
            begunAt: new Date(xmlValues(upload, "Initiated")[0] ?? ""),
          });
        if (xmlValues(xml, "IsTruncated")[0] !== "true") break;
        after = {
          "key-marker": xmlValues(xml, "NextKeyMarker")[0] ?? "",
          "upload-id-marker": xmlValues(xml, "NextUploadIdMarker")[0] ?? "",
        };
      }
      return open;
    },
  };
}
