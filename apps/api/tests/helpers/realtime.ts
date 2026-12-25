import type { RealtimeEvent } from "@app/types";
import type { Hono } from "hono";
import { TEST_AUTH_COOKIE } from "./auth-mock";

/** `next()` answers `null` once the stream ends. `close()` looks to the API like the client leaving. */
export interface OpenedStream {
  status: number;
  headers: Headers;
  refusal: { code?: string } | null;
  next(): Promise<RealtimeEvent | null>;
  /** Events up to and including the first `accept` matches, or to the stream's end. */
  until(accept: (event: RealtimeEvent) => boolean): Promise<RealtimeEvent[]>;
  close(): Promise<void>;
}

// biome-ignore lint/suspicious/noExplicitAny: the app under test, whatever its env
type AnyHono = Hono<any>;

export async function openRealtime(
  app: AnyHono,
  headers: Record<string, string> = {},
): Promise<OpenedStream> {
  const left = new AbortController();
  const raw = await app.request("http://localhost/api/v1/realtime", {
    method: "POST",
    headers: {
      cookie: TEST_AUTH_COOKIE,
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      ...headers,
    },
    body: "{}",
    signal: left.signal,
  });
  if (raw.status !== 200 || !raw.body) {
    const refusal = (await raw.json().catch(() => null)) as { code?: string } | null;
    return {
      status: raw.status,
      headers: raw.headers,
      refusal,
      next: async () => null,
      until: async () => [],
      close: async () => undefined,
    };
  }
  const reader = raw.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  let done = false;
  async function next(): Promise<RealtimeEvent | null> {
    for (;;) {
      const end = buffered.indexOf("\n\n");
      if (end !== -1) {
        const block = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (data) return JSON.parse(data) as RealtimeEvent;
        continue;
      }
      if (done) return null;
      const read = await reader.read().catch(() => ({ done: true as const, value: undefined }));
      if (read.done) done = true;
      else buffered += decoder.decode(read.value, { stream: true });
    }
  }
  return {
    status: raw.status,
    headers: raw.headers,
    refusal: null,
    next,
    async until(accept) {
      const seen: RealtimeEvent[] = [];
      for (;;) {
        const event = await next();
        if (event === null) return seen;
        seen.push(event);
        if (accept(event)) return seen;
      }
    },
    async close() {
      left.abort();
      await reader.cancel().catch(() => undefined);
    },
  };
}

/** Whether an event announces a change of `action`, with `id` among its ids when given. */
export function announces(event: RealtimeEvent, action: string, id?: string): boolean {
  if (event.type !== "changed" || event.changes === null) return false;
  return event.changes.some(
    (change) => change.action === action && (id === undefined || (change.ids ?? []).includes(id)),
  );
}
