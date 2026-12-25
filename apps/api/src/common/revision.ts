import { entityTag, IF_MATCH_HEADER } from "@app/types";
import type { Context } from "hono";
import type { HonoEnv } from "../types";
import { AppError } from "./errors";

/**
 * Optimistic concurrency through `If-Match`.
 * The service checks the revision only after the tenant's 404 and the
 * guards, so a precondition never confirms another organization's row exists.
 */

/** The revision `If-Match` names, or why it names none. */
export type IfMatch = { revision: number } | { missing: string };

const EXAMPLE = 'quoted, as its ETag: "3"';
const ONE_STRONG_TAG = /^"(\d{1,9})"$/;

/** Accepts one strong entity tag holding a revision. */
export function parseIfMatch(value: string | undefined): IfMatch {
  const header = value?.trim();
  if (!header) return { missing: `Send ${IF_MATCH_HEADER} with the revision you read, ${EXAMPLE}` };
  if (header === "*") {
    return {
      missing: `${IF_MATCH_HEADER}: * names no revision: send the one you read, ${EXAMPLE}`,
    };
  }
  if (header.startsWith("W/")) {
    return { missing: `A weak entity tag names no revision: send the strong one, ${EXAMPLE}` };
  }
  const match = ONE_STRONG_TAG.exec(header);
  if (!match?.[1]) return { missing: `${IF_MATCH_HEADER} holds one revision, ${EXAMPLE}` };
  return { revision: Number(match[1]) };
}

/** Read by `defineRoute` alone. */
export function ifMatchOf(c: Context<HonoEnv>): IfMatch {
  return parseIfMatch(c.req.header(IF_MATCH_HEADER));
}

/** The revision the contract read, for the service. Throws on a route that declares no `If-Match`. */
export function requireRevision(c: Context<HonoEnv>): IfMatch {
  const ifMatch = c.get("ifMatch");
  if (!ifMatch) throw new Error("This route reads If-Match, which its contract does not declare");
  return ifMatch;
}

/** Call once the row is locked: 428 with no revision, 412 with the current `ETag` when it moved on. */
export function checkRevision(ifMatch: IfMatch, current: number): void {
  if ("missing" in ifMatch) throw new AppError(ifMatch.missing, "REVISION_REQUIRED");
  if (ifMatch.revision !== current) {
    throw new AppError(
      `Changed since revision ${ifMatch.revision}: read it again, then apply the change to revision ${current}`,
      "REVISION_CHANGED",
      { headers: { ETag: entityTag(current) } },
    );
  }
}

export function revisionIn(body: unknown): number | null {
  if (typeof body !== "object" || body === null || !("data" in body)) return null;
  const { data } = body as { data: unknown };
  if (typeof data !== "object" || data === null || !("revision" in data)) return null;
  const { revision } = data as { revision: unknown };
  return typeof revision === "number" ? revision : null;
}

export function tagRevision(response: Response, body: unknown): void {
  const revision = revisionIn(body);
  if (revision !== null) response.headers.set("ETag", entityTag(revision));
}
