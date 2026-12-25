import {
  deadline as bounded,
  type Deadline,
  fetchWithin as fetchBounded,
} from "@app/utils/outbound";
import { SECOND } from "@app/utils/time";
import { refuseInsideTransaction } from "./transaction-scope";

/**
 * The API's one door to another service. Each call refuses to start inside
 * an open transaction, which it would hold while waiting, and whose rollback
 * it could not undo. pg-boss is this database, so it goes through neither.
 */

export { OversizedAnswer, readAtMost, UnansweredError } from "@app/utils/outbound";

/** `deadline()`, refused inside an open transaction. */
export function deadline(timeoutMs: number, caller?: AbortSignal | null): Deadline {
  refuseInsideTransaction("A vendor's request");
  return bounded(timeoutMs, caller);
}

type Input = string | URL | Request;
type Init = RequestInit & { duplex?: "half" };

/** `fetchWithin()`, refused inside an open transaction. */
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
  read?: (response: Response) => T | Promise<T>,
): Promise<T | Response> {
  refuseInsideTransaction("A vendor's request");
  return read ? fetchBounded(timeoutMs, input, init, read) : fetchBounded(timeoutMs, input, init);
}

/** A throttled vendor's wait in milliseconds, from `Retry-After` or OpenAI's `retry-after-ms`. */
export function retryAfterMs(
  headers: Record<string, string> | undefined,
  now = Date.now(),
): number | null {
  const ms = Number(headers?.["retry-after-ms"]);
  if (Number.isFinite(ms) && ms >= 0) return Math.ceil(ms);
  const value = headers?.["retry-after"];
  if (value === undefined) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * SECOND);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}
