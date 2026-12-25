import type { LiveEvent } from "@app/types/modules/live/dto";
import type { Api } from "./api.ts";
import { ApiRefusal } from "./errors.ts";

/**
 * The board's room, heard as a listener: `joined`, then
 * each `changed` file, until `ended`. A cut is joined again, after a pause that grows to 30 s.
 */

/** Each `data:` of a server-sent stream, parsed. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true }).replaceAll("\r\n", "\n");
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      if (data) yield JSON.parse(data);
      end = buffer.indexOf("\n\n");
    }
  }
}

export interface RoomOptions {
  api: Api;
  boardId: string;
  signal: AbortSignal;
  wait: (ms: number) => Promise<void>;
  onEvent: (event: LiveEvent) => Promise<void>;
  /** A cut, said once per cut. */
  onCut?: (error: unknown) => void;
}

const FIRST_PAUSE_MS = 1000;
const LAST_PAUSE_MS = 30_000;
/** Refusals no reconnection changes: the link, its access, the board. */
const FINAL = new Set([401, 403, 404]);

/** Listens until the room ends (`ended`) or `signal` aborts; throws the API's final refusals. */
export async function listen(options: RoomOptions): Promise<"ended" | "aborted"> {
  const { api, boardId, signal } = options;
  let pause = FIRST_PAUSE_MS;
  while (!signal.aborted) {
    try {
      const body = await api.stream(`/api/v1/boards/${boardId}/live`, signal);
      for await (const event of sseEvents(body)) {
        const heard = event as LiveEvent;
        if (heard.type === "joined") pause = FIRST_PAUSE_MS;
        await options.onEvent(heard);
        if (heard.type === "ended") return "ended";
      }
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof ApiRefusal && FINAL.has(error.status)) throw error;
      options.onCut?.(error);
    }
    if (signal.aborted) break;
    await options.wait(pause);
    pause = Math.min(pause * 2, LAST_PAUSE_MS);
  }
  return "aborted";
}
