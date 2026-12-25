import { ApiRequestError } from "@app/data/api-client";
import { isOrganizationGone, isSessionGone } from "@app/data/transport";

/*
 * The refusals the browser recovers from by itself (`isSessionGone()`, `isOrganizationGone()`,
 * which the transport reacts to), read here to tell a failed first paint from an outage.
 */

/**
 * What a failed call says of the system, for `prefetch.ts` to log it at its level:
 *
 * - `outage`, the system failing: a 5xx, a network failure, a timeout, a fault in the code;
 * - `refusal`, a 4xx, the system working: a rule applied to this request, a 403 among them;
 * - `recovered`, a refusal the browser mends by itself once the page loads.
 */
export type Failure = "outage" | "refusal" | "recovered";

export function failureOf(error: unknown): Failure {
  const status = error instanceof ApiRequestError ? error.status : undefined;
  if (status === undefined || status < 400 || status >= 500) return "outage";
  const refusal = error as ApiRequestError;
  return isSessionGone(refusal) || isOrganizationGone(refusal) ? "recovered" : "refusal";
}
