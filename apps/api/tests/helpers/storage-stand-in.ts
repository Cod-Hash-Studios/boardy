import { createHash } from "node:crypto";
import { startPeer } from "@app/testing/peer";
import { sameInConstantTime } from "@app/utils/secrets";
import { mac } from "../../src/common/signatures";
import type { ObjectStoreConfig } from "../../src/integrations/object-storage";

/**
 * A loopback stand-in of an S3-compatible store that checks the SigV4
 * signature, key, expiry and bucket of each presigned URL, as S3 does.
 * It mirrors MinIO: a client upload URL (`presignPut()`) also signs
 * `content-length` and `content-type`, and a missing or changed signed header is refused.
 */

/** What the next requests meet, in turn; `none` lets one through. */
export type StorageScript =
  | { kind: "status"; status: number }
  | { kind: "hang" }
  | { kind: "none" };

export interface StorageStandIn {
  config: ObjectStoreConfig;
  objects: Map<string, { bytes: Uint8Array; mediaType: string }>;
  /** The uploads in parts neither finished nor aborted, by their id. */
  uploads: ReadonlyMap<string, { key: string; begunAt: Date }>;
  requests: { method: string; key: string; signedHeaders: string | null }[];
  script: (...steps: StorageScript[]) => void;
  reset: () => void;
  stop: () => Promise<void>;
}

/** As long as MinIO's error body (about 400 bytes), which exceeds a small read's bound. */
const s3Error = (status: number, code: string) =>
  new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${"The stand-in refused the request. ".repeat(10)}</Message></Error>`,
    {
      status,
      headers: { "content-type": "application/xml" },
    },
  );

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** RFC 3986 encoding, which SigV4 applies to each query key and value. */
const encode = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** `null` when a signed header is missing or `host` is not signed, as S3 refuses either. */
function signatureOf(url: URL, request: Request, secret: string, region: string): string | null {
  const query = [...url.searchParams].filter(([key]) => key !== "X-Amz-Signature");
  const date = url.searchParams.get("X-Amz-Date") ?? "";
  const scope = (url.searchParams.get("X-Amz-Credential") ?? "").split("/").slice(1).join("/");
  const signed = (url.searchParams.get("X-Amz-SignedHeaders") ?? "").split(";");
  if (!signed.includes("host")) return null;
  const lines: string[] = [];
  for (const name of signed) {
    const value = name === "host" ? url.host : request.headers.get(name);
    if (value === null) return null;
    lines.push(`${name}:${value.trim().replace(/\s+/g, " ")}`);
  }
  const canonical = [
    request.method,
    url.pathname,
    query
      .map(([key, value]) => `${encode(key)}=${encode(value)}`)
      .sort()
      .join("&"),
    `${lines.join("\n")}\n`,
    signed.join(";"),
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", date, scope, sha256(canonical)].join("\n");
  const day = scope.split("/")[0] ?? "";
  if (scope !== `${day}/${region}/s3/aws4_request`) return null;
  const key = mac(mac(mac(mac(`AWS4${secret}`, day), region), "s3"), "aws4_request");
  return mac(key, toSign).toString("hex");
}

function expiryOf(url: URL): number {
  const date = url.searchParams.get("X-Amz-Date") ?? "";
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(date);
  if (!match) return 0;
  const [, y, mo, d, h, mi, s] = match.map(Number) as number[];
  return (
    Date.UTC(y ?? 0, (mo ?? 1) - 1, d, h, mi, s) +
    Number(url.searchParams.get("X-Amz-Expires") ?? 0) * 1000
  );
}

export function startStorageStandIn(
  options: { bucket?: string; uploadsAPage?: number } = {},
): StorageStandIn {
  const bucket = options.bucket ?? "app";
  /** S3's own page. */
  const uploadsAPage = options.uploadsAPage ?? 1000;
  const accessKeyId = "stand-in-access-key";
  const secretAccessKey = "stand-in-secret-key";
  const region = "eu-central-1";
  const objects = new Map<string, { bytes: Uint8Array; mediaType: string }>();
  const requests: { method: string; key: string; signedHeaders: string | null }[] = [];
  const queue: StorageScript[] = [];
  const uploads = new Map<string, { key: string; begunAt: Date; parts: Map<number, Uint8Array> }>();
  const xml = (body: string) =>
    new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, {
      headers: { "content-type": "application/xml" },
    });
  const etagOf = (bytes: Uint8Array) => `"${createHash("md5").update(bytes).digest("hex")}"`;
  /** S3's upload in parts and its copy, as MinIO answers them; `null` for any other request. */
  async function inParts(request: Request, url: URL, key: string): Promise<Response | null> {
    const source = request.headers.get("x-amz-copy-source");
    if (request.method === "PUT" && source) {
      const from = objects.get(source.split("/").slice(2).map(decodeURIComponent).join("/"));
      if (!from) return s3Error(404, "NoSuchKey");
      objects.set(key, { bytes: from.bytes.slice(), mediaType: from.mediaType });
      return xml("<CopyObjectResult><ETag>&quot;copied&quot;</ETag></CopyObjectResult>");
    }
    if (request.method === "POST" && url.searchParams.has("uploads")) {
      const id = crypto.randomUUID();
      uploads.set(id, { key, begunAt: new Date(), parts: new Map() });
      return xml(
        `<InitiateMultipartUploadResult><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
      );
    }
    if (request.method === "GET" && url.searchParams.has("uploads")) {
      const prefix = url.searchParams.get("prefix") ?? "";
      // In the order of their keys, then of their ids; a page begins past the two markers.
      const after = `${url.searchParams.get("key-marker") ?? ""}\n${url.searchParams.get("upload-id-marker") ?? ""}`;
      const left = [...uploads]
        .map(([id, { key, begunAt }]) => ({ id, key, begunAt, place: `${key}\n${id}` }))
        .filter((one) => one.key.startsWith(prefix) && one.place > after)
        .sort((a, b) => (a.place < b.place ? -1 : 1));
      const page = left.slice(0, uploadsAPage);
      const last = page.at(-1);
      return xml(
        `<ListMultipartUploadsResult><IsTruncated>${left.length > page.length}</IsTruncated><NextKeyMarker>${last?.key ?? ""}</NextKeyMarker><NextUploadIdMarker>${last?.id ?? ""}</NextUploadIdMarker>${page
          .map(
            ({ id, key, begunAt }) =>
              `<Upload><Key>${key}</Key><UploadId>${id}</UploadId><Initiated>${begunAt.toISOString()}</Initiated></Upload>`,
          )
          .join("")}</ListMultipartUploadsResult>`,
      );
    }
    const id = url.searchParams.get("uploadId");
    if (id === null) return null;
    const upload = uploads.get(id);
    if (!upload || upload.key !== key) return s3Error(404, "NoSuchUpload");
    if (request.method === "PUT") {
      const bytes = new Uint8Array(await request.arrayBuffer());
      upload.parts.set(Number(url.searchParams.get("partNumber")), bytes);
      return new Response(null, { status: 200, headers: { etag: etagOf(bytes) } });
    }
    if (request.method === "GET")
      return xml(
        `<ListPartsResult><UploadId>${id}</UploadId>${[...upload.parts.entries()]
          .sort(([a], [b]) => a - b)
          .map(
            ([part, bytes]) =>
              `<Part><PartNumber>${part}</PartNumber><ETag>${etagOf(bytes).replaceAll('"', "&quot;")}</ETag><Size>${bytes.byteLength}</Size></Part>`,
          )
          .join("")}<IsTruncated>false</IsTruncated></ListPartsResult>`,
      );
    if (request.method === "POST") {
      const named = [...(await request.text()).matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map(
        (match) => upload.parts.get(Number(match[1])),
      );
      if (named.some((part) => !part)) return s3Error(400, "InvalidPart");
      const whole = new Uint8Array(named.reduce((sum, part) => sum + (part?.byteLength ?? 0), 0));
      let at = 0;
      for (const part of named) {
        whole.set(part as Uint8Array, at);
        at += (part as Uint8Array).byteLength;
      }
      objects.set(key, { bytes: whole, mediaType: "binary/octet-stream" });
      uploads.delete(id);
      return xml(
        `<CompleteMultipartUploadResult><Key>${key}</Key></CompleteMultipartUploadResult>`,
      );
    }
    if (request.method === "DELETE") {
      uploads.delete(id);
      return new Response(null, { status: 204 });
    }
    return s3Error(405, "MethodNotAllowed");
  }
  const peer = startPeer(async (request) => {
    const url = new URL(request.url);
    const [, inBucket, ...rest] = url.pathname.split("/");
    const key = rest.map(decodeURIComponent).join("/");
    requests.push({
      method: request.method,
      key,
      signedHeaders: url.searchParams.get("X-Amz-SignedHeaders"),
    });
    const credential = url.searchParams.get("X-Amz-Credential") ?? "";
    if (credential.split("/")[0] !== accessKeyId) return s3Error(403, "InvalidAccessKeyId");
    const expected = signatureOf(url, request, secretAccessKey, region);
    const given = url.searchParams.get("X-Amz-Signature") ?? "";
    if (expected === null || !sameInConstantTime(given, expected))
      return s3Error(403, "SignatureDoesNotMatch");
    if (Date.now() > expiryOf(url)) return s3Error(403, "AccessDenied");
    if (inBucket !== bucket) return s3Error(404, "NoSuchBucket");

    const step = queue.shift();
    if (step?.kind === "status") return s3Error(step.status, "Scripted");
    if (step?.kind === "hang")
      return new Promise<Response>((resolve) =>
        request.signal.addEventListener("abort", () => resolve(s3Error(499, "Abandoned")), {
          once: true,
        }),
      );
    const answered = await inParts(request, url, key);
    if (answered) return answered;
    switch (request.method) {
      case "PUT":
        objects.set(key, {
          bytes: new Uint8Array(await request.arrayBuffer()),
          mediaType: request.headers.get("content-type") ?? "binary/octet-stream",
        });
        return new Response(null, { status: 200 });
      case "GET": {
        const object = objects.get(key);
        if (!object) return s3Error(404, "NoSuchKey");
        const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get("range") ?? "");
        if (range) {
          const start = Number(range[1]);
          const end = Math.min(Number(range[2]), object.bytes.byteLength - 1);
          return new Response(new Blob([object.bytes.slice(start, end + 1)]), {
            status: 206,
            headers: { "content-range": `bytes ${start}-${end}/${object.bytes.byteLength}` },
          });
        }
        return new Response(new Blob([object.bytes as Uint8Array<ArrayBuffer>]), {
          headers: {
            "content-type": url.searchParams.get("response-content-type") ?? object.mediaType,
          },
        });
      }
      case "DELETE":
        // S3 answers 204 whether the key was there or not.
        objects.delete(key);
        return new Response(null, { status: 204 });
      default:
        return s3Error(405, "MethodNotAllowed");
    }
  });
  return {
    config: {
      endpoint: peer.origin,
      bucket,
      accessKeyId,
      secretAccessKey,
      region,
    },
    objects,
    uploads,
    requests,
    script: (...steps) => queue.push(...steps),
    reset: () => {
      objects.clear();
      uploads.clear();
      requests.length = 0;
      queue.length = 0;
    },
    stop: () => peer.stop(),
  };
}
