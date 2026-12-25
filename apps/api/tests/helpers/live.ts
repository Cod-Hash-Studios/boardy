import type { RealtimeEvent } from "@app/types";
import type { LiveEvent } from "@app/types/modules/live/dto";
import type { LiveMovesInput } from "@app/types/modules/live/inputs";
import type { Hono } from "hono";
import type { RealAuthClient } from "./real-auth";

/** A server-sent stream read event by event: `next()` answers `null` once it ends. */
export interface Heard<E> {
  status: number;
  refusal: { code?: string } | null;
  next(): Promise<E | null>;
  /** Events up to and including the first `accept` matches; throws if the stream ends first. */
  until(accept: (event: E) => boolean): Promise<E[]>;
  close(): Promise<void>;
}

/** Reads `raw` as server-sent events; `left` aborts the request, as a browser leaving does. */
export async function heard<E>(raw: Response, left: AbortController): Promise<Heard<E>> {
  if (raw.status !== 200 || !raw.body) {
    const refusal = (await raw.json().catch(() => null)) as { code?: string } | null;
    return {
      status: raw.status,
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
  async function next(): Promise<E | null> {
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
        if (data) return JSON.parse(data) as E;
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
    refusal: null,
    next,
    async until(accept) {
      const seen: E[] = [];
      for (;;) {
        const event = await next();
        if (event === null)
          throw new Error(`the stream ended unmatched after ${JSON.stringify(seen)}`);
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

const STREAM_INIT = {
  method: "POST",
  headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
  body: "{}",
};

/** A person's tab on a board: its room, read as it comes. */
export async function openRoom(client: RealAuthClient, boardId: string): Promise<Heard<LiveEvent>> {
  const left = new AbortController();
  const raw = await client.send(`/api/v1/boards/${boardId}/live`, {
    ...STREAM_INIT,
    signal: left.signal,
  });
  return heard<LiveEvent>(raw, left);
}

/** The organization's stream, as a person's signed-in layout opens it. */
export async function openChanges(client: RealAuthClient) {
  const left = new AbortController();
  const raw = await client.send("/api/v1/realtime", { ...STREAM_INIT, signal: left.signal });
  return heard<RealtimeEvent>(raw, left);
}

// biome-ignore lint/suspicious/noExplicitAny: the app under test, whatever its env
type AnyHono = Hono<any>;

/** A move as the editor posts it: no cookie, the room's key alone. */
export async function postMoves(app: AnyHono, moves: LiveMovesInput): Promise<Response> {
  return app.request("http://localhost/api/v1/live/moves", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(moves),
  });
}

/** The room's key and connection, from its first event. */
export async function joinedOf(room: Heard<LiveEvent>) {
  const first = await room.next();
  if (first?.type !== "joined") throw new Error(`the room opened on ${JSON.stringify(first)}`);
  const { key } = first;
  if (key === null) throw new Error("a tab's room joined without a key");
  return { ...first, key };
}

/** An agent link's room on a board: its bearer alone, no cookie, as the synced folder opens it. */
export async function openAgentRoom(
  app: AnyHono,
  secret: string,
  boardId: string,
): Promise<Heard<LiveEvent>> {
  const left = new AbortController();
  const raw = await app.request(`http://localhost/api/v1/boards/${boardId}/live`, {
    ...STREAM_INIT,
    headers: { ...STREAM_INIT.headers, authorization: `Bearer ${secret}` },
    signal: left.signal,
  });
  return heard<LiveEvent>(raw, left);
}

/** A visitor's cursor on the page they read, as the public page posts it (BRD-08). */
// biome-ignore lint/suspicious/noExplicitAny: the app under test, whatever its env
export function postVisitMoves(app: any, body: Record<string, unknown>): Promise<Response> {
  return app.request("http://localhost/api/v1/public/board/moves", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  });
}

/** Someone reading a board by its public link says they are there, as the public page does (BRD-41). */
// biome-ignore lint/suspicious/noExplicitAny: the app under test, whatever its env
export function postVisit(app: any, body: Record<string, unknown>): Promise<Response> {
  return app.request("http://localhost/api/v1/public/board/presence", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  });
}
