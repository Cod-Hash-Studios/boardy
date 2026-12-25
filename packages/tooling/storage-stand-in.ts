#!/usr/bin/env bun
/**
 * An S3-compatible object store for the preview and the end-to-end suite, which start no MinIO:
 * the screens' files, images, videos (sent in parts, read by ranges), assets and exports need one (`apps/api/src/modules/screens`). It keeps
 * each object in memory for the process's life, on the loopback alone, and checks no signature: a
 * stand-in for a laptop, never a store. The API's tests use their own, which checks SigV4
 * (`apps/api/tests/helpers/storage-stand-in.ts`).
 *
 * `bun packages/tooling/storage-stand-in.ts <port>` serves it; `startStorageStandIn(port)` from a script.
 */

import { STAND_IN_STORE } from "./storage-stand-in-env";

export function startStorageStandIn(port: number) {
  const objects = new Map<string, { bytes: Uint8Array; mediaType: string }>();
  const notFound = () =>
    new Response('<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code></Error>', {
      status: 404,
      headers: { "content-type": "application/xml" },
    });
  /** S3's uploads in parts, by their id: each part as sent, until made whole. */
  const uploads = new Map<string, { key: string; parts: Map<number, Uint8Array> }>();
  const xml = (body: string) =>
    new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, {
      headers: { "content-type": "application/xml" },
    });
  const etagOf = (bytes: Uint8Array) =>
    `"${new Bun.CryptoHasher("md5").update(bytes).digest("hex")}"`;
  /** An upload in parts and a copy, as MinIO answers them; `null` for any other request. */
  async function inParts(request: Request, url: URL, key: string): Promise<Response | null> {
    const source = request.headers.get("x-amz-copy-source");
    if (request.method === "PUT" && source) {
      const from = objects.get(source.split("/").slice(2).map(decodeURIComponent).join("/"));
      if (!from) return notFound();
      objects.set(key, { bytes: from.bytes.slice(), mediaType: from.mediaType });
      return xml("<CopyObjectResult><ETag>&quot;copied&quot;</ETag></CopyObjectResult>");
    }
    if (request.method === "POST" && url.searchParams.has("uploads")) {
      const id = crypto.randomUUID();
      uploads.set(id, { key, parts: new Map() });
      return xml(
        `<InitiateMultipartUploadResult><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
      );
    }
    const id = url.searchParams.get("uploadId");
    if (id === null) return null;
    const upload = uploads.get(id);
    if (!upload || upload.key !== key) return notFound();
    if (request.method === "PUT") {
      const bytes = new Uint8Array(await request.arrayBuffer());
      upload.parts.set(Number(url.searchParams.get("partNumber")), bytes);
      return new Response(null, { status: 200, headers: { etag: etagOf(bytes) } });
    }
    if (request.method === "GET")
      return xml(
        `<ListPartsResult>${[...upload.parts.entries()]
          .sort(([a], [b]) => a - b)
          .map(
            ([part, bytes]) =>
              `<Part><PartNumber>${part}</PartNumber><ETag>${etagOf(bytes).replaceAll('"', "&quot;")}</ETag><Size>${bytes.byteLength}</Size></Part>`,
          )
          .join("")}</ListPartsResult>`,
      );
    if (request.method === "POST") {
      const named = [...(await request.text()).matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map(
        (match) => upload.parts.get(Number(match[1])) ?? new Uint8Array(),
      );
      const whole = new Uint8Array(named.reduce((sum, part) => sum + part.byteLength, 0));
      let at = 0;
      for (const part of named) {
        whole.set(part, at);
        at += part.byteLength;
      }
      objects.set(key, { bytes: whole, mediaType: "application/octet-stream" });
      uploads.delete(id);
      return xml(
        `<CompleteMultipartUploadResult><Key>${key}</Key></CompleteMultipartUploadResult>`,
      );
    }
    return new Response(null, { status: 405 });
  }
  return Bun.serve({
    port,
    hostname: "127.0.0.1",
    // A board's archive export runs to hundreds of megabytes at most.
    maxRequestBodySize: 1024 * 1024 * 1024,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/health") return new Response("ok");
      const [, bucket, ...rest] = url.pathname.split("/");
      const key = rest.map(decodeURIComponent).join("/");
      if (bucket !== STAND_IN_STORE.bucket || !key) return notFound();
      const answered = await inParts(request, url, key);
      if (answered) return answered;
      switch (request.method) {
        case "PUT":
          objects.set(key, {
            bytes: new Uint8Array(await request.arrayBuffer()),
            mediaType: request.headers.get("content-type") ?? "application/octet-stream",
          });
          return new Response(null, { status: 200 });
        case "GET":
        case "HEAD": {
          const object = objects.get(key);
          if (!object) return notFound();
          const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get("range") ?? "");
          if (range && request.method === "GET") {
            const start = Number(range[1]);
            const end = Math.min(Number(range[2]), object.bytes.byteLength - 1);
            return new Response(new Blob([object.bytes.slice(start, end + 1)]), {
              status: 206,
              headers: { "content-range": `bytes ${start}-${end}/${object.bytes.byteLength}` },
            });
          }
          return new Response(
            request.method === "HEAD" ? null : new Blob([object.bytes as Uint8Array<ArrayBuffer>]),
            {
              headers: {
                "content-type": url.searchParams.get("response-content-type") ?? object.mediaType,
                "content-length": String(object.bytes.byteLength),
              },
            },
          );
        }
        case "DELETE":
          objects.delete(key);
          return new Response(null, { status: 204 });
        default:
          return new Response(null, { status: 405 });
      }
    },
  });
}

if (import.meta.main) {
  const port = Number(Bun.argv[2] ?? process.env.E2E_STORAGE_PORT);
  if (!Number.isInteger(port) || port <= 0) {
    console.error(
      "FAIL   give the stand-in's port: bun packages/tooling/storage-stand-in.ts <port>",
    );
    process.exit(1);
  }
  startStorageStandIn(port);
  console.info(`OK     object store stand-in on http://127.0.0.1:${port}`);
}
