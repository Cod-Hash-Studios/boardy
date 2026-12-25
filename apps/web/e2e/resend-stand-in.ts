import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";

/**
 * A stand-in for Resend's `POST /emails`: the API's production build refuses
 * to start without a mail provider. The SDK reaches it through `RESEND_BASE_URL`.
 * It keeps no message: the suite reads mail from the database (`e2e/db.ts`).
 */

const port = Number(process.env.E2E_RESEND_PORT);
if (!Number.isInteger(port) || port <= 0) throw new Error("E2E_RESEND_PORT is not set");

function answer(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function refuse(response: ServerResponse, statusCode: number, name: string, message: string) {
  answer(response, statusCode, { statusCode, name, message });
}

createServer((request, response) => {
  if (request.method === "GET" && request.url === "/health") return answer(response, 200, "ok");
  if (request.method !== "POST" || request.url !== "/emails")
    return refuse(response, 404, "not_found", "The requested endpoint does not exist.");
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    if (!/^Bearer \S+$/.test(request.headers.authorization ?? ""))
      return refuse(
        response,
        401,
        "missing_api_key",
        "Missing API key in the authorization header.",
      );
    let message: Record<string, unknown> | null = null;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
    } catch {
      message = null;
    }
    for (const field of ["from", "to", "subject"]) {
      if (!message?.[field])
        return refuse(response, 422, "validation_error", `The \`${field}\` field is missing.`);
    }
    if (!message?.html && !message?.text)
      return refuse(response, 422, "validation_error", "Either `html` or `text` must be provided.");
    answer(response, 200, { id: randomUUID() });
  });
}).listen(port, "127.0.0.1");
