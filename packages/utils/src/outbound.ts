/**
 * Every outbound request waits a bounded time. A peer that never answers would
 * otherwise hold a render or a sign-in for undici's five minutes.
 *
 * It runs in browsers too, so it builds signals by hand: Safari before 17.4
 * lacks `AbortSignal.any`.
 */

export type Unanswered = "timeout" | "aborted" | "network";

const MESSAGES: Record<Unanswered, string> = {
  timeout: "The request got no answer in time",
  aborted: "The request was abandoned",
  network: "The request could not reach its destination",
};

export class UnansweredError extends Error {
  readonly reason: Unanswered;

  constructor(reason: Unanswered, cause: unknown) {
    super(MESSAGES[reason], { cause });
    this.name = "UnansweredError";
    this.reason = reason;
  }
}

export interface Deadline {
  readonly signal: AbortSignal;
  stoppedBy: () => "timeout" | "aborted" | null;
  /**
   * Stops the timer. The caller's signal still aborts this one afterwards, so
   * a caller that leaves while a body streams stops the stream.
   */
  clear: () => void;
  /**
   * Also drops the listener on the caller's signal. A signal that outlives
   * many calls would otherwise keep one listener per call.
   */
  release: () => void;
}

export function deadline(timeoutMs: number, caller?: AbortSignal | null): Deadline {
  const controller = new AbortController();
  let stoppedBy: "timeout" | "aborted" | null = null;
  const stop = (why: "timeout" | "aborted", reason: unknown) => {
    if (stoppedBy) return;
    stoppedBy = why;
    controller.abort(reason);
  };
  const timer = setTimeout(
    () => stop("timeout", new DOMException("The request timed out", "TimeoutError")),
    timeoutMs,
  );
  const onAbort = () => stop("aborted", caller?.reason);
  if (caller?.aborted) onAbort();
  else caller?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    stoppedBy: () => stoppedBy,
    clear: () => clearTimeout(timer),
    release: () => {
      clearTimeout(timer);
      caller?.removeEventListener("abort", onAbort);
    },
  };
}

/** `new Response()` refuses a body for these statuses. */
const NULL_BODY = new Set([101, 103, 204, 205, 304]);

/** Far past any real answer, and short of what a hostile peer could use to exhaust memory. */
export const DEFAULT_ANSWER_BYTES = 16 * 1024 * 1024;

export class OversizedAnswer extends Error {
  override name = "OversizedAnswer";
}

/** No `Blob`, because React Native's refuses bytes. */
async function bodyWithin(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new OversizedAnswer(`The answer is longer than the ${maxBytes} bytes it may hold`);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

const readsBytes = new WeakMap<typeof Response, Promise<boolean>>();

/**
 * React Native's `Response` (whatwg-fetch) reads each byte as one character,
 * so there the answer is handed on as text. The probe runs per constructor,
 * so a test's replacement is probed for itself.
 */
function holdsBytes(): Promise<boolean> {
  const kind = Response;
  let asked = readsBytes.get(kind);
  if (!asked) {
    // A constructor that throws on bytes is caught as one that reads them wrong.
    asked = Promise.resolve()
      .then(() => new kind(Uint8Array.of(0xc3, 0xa9)).text())
      .then((text) => text === "é")
      .catch(() => false);
    readsBytes.set(kind, asked);
  }
  return asked;
}

/**
 * Reads the whole body within the deadline, so later reads never wait on the
 * network. A body past `maxBytes` throws `OversizedAnswer`.
 */
export function readAtMost(maxBytes: number): (response: Response) => Promise<Response> {
  return async (response) => {
    const bytes =
      NULL_BODY.has(response.status) || !response.body
        ? null
        : await bodyWithin(response.body, maxBytes);
    const body =
      bytes && !(await holdsBytes()) ? new TextDecoder().decode(bytes) : (bytes as BodyInit | null);
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}

type Input = string | URL | Request;
type Init = RequestInit & { duplex?: "half" };

/**
 * The deadline covers `read`, so by default the whole body is read within it.
 * A caller that streams the body on passes `(response) => response`, and then
 * only the headers are bounded.
 *
 * Throws `UnansweredError` when no answer came and rethrows anything else,
 * which is a fault in the code. `fetch` is read on each call so a test can replace it.
 */
export async function fetchWithin(timeoutMs: number, input: Input, init?: Init): Promise<Response>;
export async function fetchWithin<T>(
  timeoutMs: number,
  input: Input,
  init: Init | undefined,
  read: (response: Response) => T | Promise<T>,
): Promise<T>;
export async function fetchWithin<T>(
  timeoutMs: number,
  input: Input,
  init?: Init,
  read: (response: Response) => T | Promise<T> = readAtMost(DEFAULT_ANSWER_BYTES) as (
    response: Response,
  ) => Promise<T>,
): Promise<T> {
  const within = deadline(
    timeoutMs,
    init?.signal ?? (input instanceof Request ? input.signal : null),
  );
  // A streamed body must still stop when the caller's signal aborts.
  let streamed = false;
  try {
    const response = await fetch(input, { ...init, signal: within.signal });
    const result = await read(response);
    streamed = result === response;
    return result;
  } catch (error) {
    const stoppedBy = within.stoppedBy();
    if (stoppedBy) throw new UnansweredError(stoppedBy, error);
    // `fetch` rejects with a `TypeError` when the connection fails, and a
    // body read with one when the connection drops.
    if (error instanceof TypeError) throw new UnansweredError("network", error);
    throw error;
  } finally {
    if (streamed) within.clear();
    else within.release();
  }
}
