import { fetchWithin, readAtMost } from "@app/utils/outbound";
import { ApiRefusal } from "./errors.ts";

/** A call's deadline: a peer that never answers frees the queue's slot. */
const CALL_MS = 30_000;
/** A video of 200 MB on a slow link. */
const UPLOAD_MS = 30 * 60_000;
/** A stream's headers; its body is the room, open for hours. */
const OPEN_MS = 15_000;
/** A screen's image or an asset read at its signed address. */
const FILE_BYTES = 32 * 1024 * 1024;

interface Problem {
  code?: string;
  detail?: string;
}

/** The API as the link calls it: its bearer on every call, never a cookie. */
export class Api {
  readonly origin: string;
  private readonly secret: string;

  constructor(origin: string, secret: string) {
    this.origin = origin;
    this.secret = secret;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    // The type on every call, a body-less POST included: the CSRF guard reads a missing one as a form.
    return {
      authorization: `Bearer ${this.secret}`,
      "content-type": "application/json",
      accept: "application/json",
      ...extra,
    };
  }

  /** A JSON call, answered its envelope's `data`; a refusal throws `ApiRefusal`, no answer `UnansweredError`. */
  async call<T>(
    method: string,
    path: string,
    init: { json?: unknown; headers?: Record<string, string> } = {},
  ): Promise<T> {
    const response = await fetchWithin(CALL_MS, `${this.origin}${path}`, {
      method,
      headers: this.headers(init.headers),
      body: init.json === undefined ? undefined : JSON.stringify(init.json),
      redirect: "error",
    });
    if (!response.ok) throw await refusalOf(response);
    return ((await response.json()) as { data: T }).data;
  }

  /** A stream opened with a POST: its body handed on unread. */
  async stream(path: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const response = await fetchWithin(
      OPEN_MS,
      `${this.origin}${path}`,
      { method: "POST", headers: this.headers({ accept: "text/event-stream" }), signal },
      (answer) => answer,
    );
    if (!response.ok) throw await refusalOf(response);
    if (!response.body) throw new ApiRefusal(502, "NO_BODY", "The stream has no body", null);
    return response.body;
  }

  /** A file's raw bytes to an upload address of the board: no bearer, which another origin must never receive. */
  async upload(url: string, bytes: Uint8Array, mediaType: string): Promise<void> {
    const response = await fetchWithin(UPLOAD_MS, url, {
      method: "PUT",
      headers: { "content-type": mediaType },
      body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
      redirect: "error",
    });
    if (!response.ok) throw await refusalOf(response);
    await response.body?.cancel();
  }

  /** A file at a signed address of the board: no bearer, which another origin must never receive. */
  async download(url: string): Promise<Uint8Array> {
    const response = await fetchWithin(
      CALL_MS,
      url,
      { redirect: "follow" },
      readAtMost(FILE_BYTES),
    );
    if (!response.ok) throw await refusalOf(response);
    return new Uint8Array(await response.arrayBuffer());
  }
}

async function refusalOf(response: Response): Promise<ApiRefusal> {
  let problem: Problem = {};
  try {
    problem = (await response.json()) as Problem;
  } catch {
    // Not a Problem Details: the status speaks alone.
  }
  const after = Number(response.headers.get("retry-after"));
  return new ApiRefusal(
    response.status,
    problem.code ?? `HTTP_${response.status}`,
    problem.detail ?? response.statusText,
    Number.isFinite(after) && after > 0 ? after : null,
  );
}
