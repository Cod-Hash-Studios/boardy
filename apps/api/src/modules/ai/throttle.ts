import { MINUTE, secondsOf } from "@app/utils/time";
import { rateLimited } from "../../common/errors";
import type { Caller } from "../auth";
import { consumeThrottle, type ThrottleRule } from "../rate-limit";

/**
 * Per person, whatever the task. The budget bounds what the organization pays, and this bounds what
 * one member, or a script holding their session, can spend of it.
 */
const AI_REQUESTS: ThrottleRule = {
  policy: "ai-requests",
  limit: 20,
  windowSeconds: secondsOf(MINUTE),
};

/**
 * Call it before anything is written or streamed, since a stream's status leaves with its first
 * byte. A job's call is not counted again, since its request was.
 */
export async function admitAiRequest(caller: Caller): Promise<void> {
  const spent = await consumeThrottle(`ai:${caller.user.id}`, AI_REQUESTS);
  if (!spent.allowed) throw rateLimited("Too many AI requests from this person", spent.throttled);
}
