import { MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { AppError, rateLimited } from "../../../common/errors";
import type { Grant } from "../../../db/tenant";
import { type Caller, spendAgentBudget } from "../../auth";
import { consumeThrottle, type ThrottleRule } from "../../rate-limit";
import { isUnbounded } from "./common";

/**
 * What a link sends in half an hour, whatever the way (a tool's text, base64, an upload address, a
 * batch's), written over or not: 5 GB, counted in kilobytes, a file for 500 at least. So 10,000
 * files at most: a board of thousands of screens comes in at once, and small files are bounded still.
 */
export const UPLOADS = {
  rule: {
    policy: "agent-upload",
    limit: 5_000_000,
    windowSeconds: secondsOf(30 * MINUTE),
  } satisfies ThrottleRule,
  key: (linkId: string) => `agent-upload:${linkId}`,
  placedKey: (organizationId: string) => `placed-files:${organizationId}`,
  units: (bytes: number, files = 1) => Math.max(500 * files, Math.ceil(bytes / 1000)),
};

/** Counts bytes a link sends, before the store takes them; past its most, a 429. */
export const spendUpload = (linkId: string, bytes: number, files = 1) =>
  spend(UPLOADS.key(linkId), "link", UPLOADS.units(bytes, files));

/**
 * The same for what an organization places on its boards, whoever asks: a file, a video begun, a
 * board copied. Several asked at once all pass `assertRoomFor`, and a video never finished counts in
 * no bound, yet the store keeps each until its sweep. An honest use never meets it: it is all the
 * files the organization may hold.
 */
export async function spendPlaced(grant: Grant, bytes: number, files = 1): Promise<void> {
  if (await isUnbounded(grant)) return;
  await spend(UPLOADS.placedKey(grant.organizationId), "organization", UPLOADS.units(bytes, files));
}

async function spend(key: string, who: string, units: number): Promise<void> {
  const spent = await consumeThrottle(key, UPLOADS.rule, units);
  if (spent.allowed) return;
  const minutes = Math.ceil(spent.throttled.retryAfterSeconds / 60);
  throw rateLimited(
    `this ${who} sent its most for now: again in ${minutes} minutes`,
    spent.throttled,
  );
}

/** The same for a caller: a person signed in sends within their own requests' limits alone. */
export async function spendSent(caller: Caller, bytes: number, files = 1): Promise<void> {
  if (caller.agent) await spendUpload(caller.agent.linkId, bytes, files);
}

/** How long a file waits for its link's write budget, refilled each second, before it is refused. */
const PACED_MS = 20 * SECOND;

/** A folder sent at once runs ahead of its link's budget: paced here, so its terminal sees no refusal. */
export async function spendPaced(linkId: string, organizationId: string): Promise<void> {
  const until = performance.now() + PACED_MS;
  for (;;) {
    try {
      return await spendAgentBudget(linkId, organizationId);
    } catch (error) {
      const wait =
        error instanceof AppError ? Number(error.options.headers?.["Retry-After"]) * SECOND : NaN;
      if (!(performance.now() + wait < until)) throw error;
      await Bun.sleep(wait);
    }
  }
}
