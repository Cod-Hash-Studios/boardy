import { isRequestId } from "@app/utils/request-id";

/**
 * Headers `src/proxy.ts` sets on the incoming request. They live here because importing
 * `src/proxy.ts` from a server module pulls in the whole next-intl middleware.
 */

/** Lets a server component redirect back to the path after login. */
export const PATHNAME_HEADER = "x-pathname";

/** One id per page request, forwarded to its API calls. The API keeps a valid one, so page and API logs match. */
export const REQUEST_ID_HEADER = "x-request-id";

/** The incoming id when the API would keep it, else a new UUID, so the page and the API log the same value. */
export function resolveRequestId(incoming: string | null): string {
  return isRequestId(incoming) ? incoming : crypto.randomUUID();
}

/** Relayed as the edge left it. Only the API parses it (`apps/api/src/common/client-ip.ts`). */
export const FORWARDED_FOR_HEADER = "x-forwarded-for";

/** W3C Trace Context (Level 1). */
export const TRACEPARENT_HEADER = "traceparent";
export const TRACESTATE_HEADER = "tracestate";

/** Per the recommendation, version `ff` and all-zero ids are invalid. */
function isValidTraceparent(value: string): boolean {
  const match = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(value);
  return (
    match !== null &&
    match[1] !== "ff" &&
    !/^0+$/.test(match[2] ?? "") &&
    !/^0+$/.test(match[3] ?? "")
  );
}

function isValidTracestate(value: string): boolean {
  return /^[\x20-\x7e]{1,512}$/.test(value) && value.split(",").length <= 32;
}

/**
 * The headers that tie each API request of the web server to the request it serves.
 * The route proxy and every server-side read send them, signed in or not.
 * Without `x-forwarded-for`, the API would count every visitor under this server's address.
 * A malformed trace header is dropped, as the recommendation asks.
 */
export function relayedHeaders(incoming: Headers): Record<string, string> {
  const forwardedFor = incoming.get(FORWARDED_FOR_HEADER);
  const traceparent = incoming.get(TRACEPARENT_HEADER)?.trim().toLowerCase() ?? "";
  const tracestate = incoming.get(TRACESTATE_HEADER)?.trim() ?? "";
  const traced = isValidTraceparent(traceparent);
  return {
    [REQUEST_ID_HEADER]: resolveRequestId(incoming.get(REQUEST_ID_HEADER)),
    ...(forwardedFor ? { [FORWARDED_FOR_HEADER]: forwardedFor } : {}),
    ...(traced ? { [TRACEPARENT_HEADER]: traceparent } : {}),
    ...(traced && isValidTracestate(tracestate) ? { [TRACESTATE_HEADER]: tracestate } : {}),
  };
}
