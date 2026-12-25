import { createHash } from "node:crypto";
import { LIMITS } from "@app/types";
import { HOUR, MINUTE, secondsOf } from "@app/utils/time";
import { AppError } from "../../common/errors";
import { withTransaction } from "../../db/tenant";
import {
  answerReservation,
  deleteKey,
  deleteReservation,
  findKey,
  IN_FLIGHT,
  insertReservation,
  type KeyScope,
  type Reservation,
  tryLockKey,
} from "./queries";

/**
 * After this, a key whose process died mid-work is free again. Far longer
 * than any request, since the web's proxy gives up after 30 seconds.
 */
export const IDEMPOTENCY_IN_FLIGHT_SECONDS = secondsOf(10 * MINUTE);

export interface RecordedAnswer {
  status: number;
  body: unknown;
  /** Only `REPLAYED_HEADERS`. */
  headers: Record<string, string>;
}

/** Keys sorted, so field order does not change the digest. */
function canonical(value: unknown): string {
  return JSON.stringify(value ?? null, (_, node: unknown) =>
    typeof node === "object" && node !== null && !Array.isArray(node)
      ? Object.fromEntries(Object.entries(node).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : node,
  );
}

export function fingerprintOf(operation: string, request: unknown): string {
  return createHash("sha256")
    .update(`${operation}\0${canonical(request)}`)
    .digest("hex");
}

const inFlight = () =>
  new AppError(
    "A request with this Idempotency-Key is still in flight: wait for its answer, then retry",
    "IDEMPOTENCY_KEY_IN_FLIGHT",
  );

export async function reserveKey(
  scope: KeyScope,
  fingerprint: string,
): Promise<{ replay: RecordedAnswer } | { reservation: Reservation }> {
  return withTransaction(async (tx) => {
    // Of two concurrent reservations, the loser is answered in flight.
    if (!(await tryLockKey(scope, tx))) throw inFlight();
    const found = await findKey(scope, tx);
    if (found?.live) {
      if (found.fingerprint !== fingerprint) {
        throw new AppError(
          "This Idempotency-Key was sent with another request: send a new key with this one",
          "IDEMPOTENCY_KEY_REUSED",
        );
      }
      if (found.status === IN_FLIGHT) throw inFlight();
      return {
        replay: { status: found.status, body: found.response, headers: found.headers ?? {} },
      };
    }
    // An expired key whose holder recorded its answer meanwhile is live again, so not deleted.
    if (found && !(await deleteKey(scope, tx))) throw inFlight();
    const id = await insertReservation(
      scope,
      { fingerprint, seconds: IDEMPOTENCY_IN_FLIGHT_SECONDS },
      tx,
    );
    return { reservation: { id, scope } };
  });
}

/**
 * Runs in the work's transaction, so both commit together. If the
 * reservation expired, a repeat may have taken it and done the work, so this
 * one is refused and its work rolls back.
 */
export async function recordAnswer(
  reservation: Reservation,
  answer: RecordedAnswer,
): Promise<void> {
  await withTransaction(async (tx) => {
    const recorded = await answerReservation(
      reservation,
      {
        status: answer.status,
        response: answer.body,
        headers: answer.headers,
        seconds: secondsOf(LIMITS.idempotencyRetentionHours * HOUR),
      },
      tx,
    );
    if (!recorded) throw inFlight();
  });
}

/** Only for a request that did nothing. */
export async function freeKey(reservation: Reservation): Promise<void> {
  await deleteReservation(reservation);
}
