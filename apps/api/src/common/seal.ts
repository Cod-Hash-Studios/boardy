import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  A_IM_HEADER,
  DELTA_BASE_HEADER,
  IF_NONE_MATCH_HEADER,
  IM_HEADER,
  ROWS_DELTA,
  rowsDiff,
  sealTag,
} from "@app/types";
import type { Context } from "hono";
import type { HonoEnv } from "../types";

/**
 * A read answered only where it changed (a route that answers 304
 * needs a validator of its body). The service seals what it answers, `defineRoute` says the seal
 * as the answer's `ETag` and reads `If-None-Match`:
 *
 * - the answer still reads as the seal sent: 304, no body;
 * - it changed, the request takes a delta (`A-IM: rows`) and the answer that seal named is still
 *   held here: 226 with what changed alone (`rowsDiff`, RFC 3229), which the client lays over the
 *   answer it holds and checks against the new seal;
 * - anything else: the answer whole.
 *
 * The seal is of the body, so it holds whatever the answer joins: a caller's own access, rows of
 * other tables, addresses signed for a window.
 */

/** The answer with its seal: a digest of everything else it says, in the order it says it. */
export function sealed<T extends object>(answer: T): T & { seal: string } {
  const seal = createHash("sha256").update(JSON.stringify(answer)).digest("base64url").slice(0, 22);
  return { ...answer, seal };
}

function sealIn(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("data" in body)) return null;
  const { data } = body as { data: unknown };
  if (typeof data !== "object" || data === null || !("seal" in data)) return null;
  const { seal } = data as { seal: unknown };
  return typeof seal === "string" ? seal : null;
}

/** The tags `If-None-Match` names, each compared weakly as a read is (RFC 9110, 13.1.2). */
function tagsOf(header: string | undefined): string[] {
  return (header ?? "")
    .split(",")
    .map((one) => one.trim().replace(/^W\//, ""))
    .filter((one) => one !== "");
}

/** Under this, an answer is sent whole: what changed would spare nothing worth a second form. */
const WORTH_BYTES = 32 * 1024;

/** What the answers held may weigh in all, compressed: some hundreds of boards of a thousand screens. */
const HELD_BYTES = 32 * 1024 * 1024;

/**
 * The answers lately given, each under its address and seal, compressed: what a delta is read
 * against. In this process alone and for a while: an answer no longer held is simply sent whole.
 * The oldest read leaves first.
 */
const held = new Map<string, Uint8Array>();
let heldBytes = 0;

function hold(key: string, text: string): void {
  if (text.length < WORTH_BYTES || held.has(key)) return;
  const packed = gzipSync(text, { level: 1 });
  held.set(key, packed);
  heldBytes += packed.length;
  for (const [oldest, bytes] of held) {
    if (heldBytes <= HELD_BYTES) break;
    held.delete(oldest);
    heldBytes -= bytes.length;
  }
}

function heldAt(key: string): unknown {
  const packed = held.get(key);
  if (!packed) return undefined;
  held.delete(key);
  held.set(key, packed);
  return JSON.parse(gunzipSync(packed).toString());
}

/** For a test that needs the answers held forgotten, as after a restart. */
export function forgetSealedAnswers(): void {
  held.clear();
  heldBytes = 0;
}

/**
 * Read by `defineRoute` alone, on a success: the seal as the answer's `ETag`, and in place of the
 * answer a 304 where the request names that seal, or a 226 with what changed since the answer it
 * names, where that one is still held and the request takes a delta.
 */
export async function answerSealed(c: Context<HonoEnv>): Promise<void> {
  if (!/json/.test(c.res.headers.get("content-type") ?? "")) return;
  const text = await c.res.clone().text();
  const body: unknown = JSON.parse(text);
  const seal = sealIn(body);
  if (seal === null) return;
  const tag = sealTag(seal);
  c.res.headers.set("ETag", tag);
  const answer = (status: number, content: string | null, more: Record<string, string> = {}) => {
    const headers = new Headers(c.res.headers);
    headers.delete("Content-Length");
    if (content === null) headers.delete("Content-Type");
    for (const [name, value] of Object.entries(more)) headers.set(name, value);
    c.res = undefined;
    c.res = new Response(content, { status, headers });
  };
  const asked = tagsOf(c.req.header(IF_NONE_MATCH_HEADER));
  if (asked.includes(tag) || asked.includes("*")) return answer(304, null);
  // An answer is held under where it was read, its query included: a board's with one page open.
  const url = new URL(c.req.url);
  const at = (one: string) => `${url.pathname}${url.search} ${one}`;
  hold(at(tag), text);
  const takes = (c.req.header(A_IM_HEADER) ?? "")
    .split(",")
    .some((one) => one.trim() === ROWS_DELTA);
  if (!takes) return;
  for (const base of asked) {
    const before = heldAt(at(base));
    if (before === undefined) continue;
    const delta = rowsDiff(before, body);
    if (delta === null) return;
    const said = JSON.stringify(delta);
    // Most of it changed (its addresses signed for a new window): the whole is as short.
    if (said.length * 2 > text.length) return;
    return answer(226, said, { [IM_HEADER]: ROWS_DELTA, [DELTA_BASE_HEADER]: base });
  }
}
