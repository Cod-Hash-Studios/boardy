import { log } from "./logger";

/**
 * Deleting a copy held outside our database, such as a stored object. The
 * holder is asked until it confirms, the row kept meanwhile. A deletion is
 * bounded by attempts or by a window, then given up and logged as an error.
 * Failed asks are warned of once per run, so an outage does not log a line per copy.
 */
export interface OutsideDeletionRule {
  /** As the logs name it. */
  what: string;
  /** Failed asks before giving up. Absent, a window in the statements bounds it. */
  maxAttempts?: number;
}

export interface OutsideDeletion<Copy> {
  remove: (copy: Copy) => Promise<"confirmed" | { failure: string }>;
  /** Deletes or marks the row. */
  confirmed: (copy: Copy) => Promise<void>;
  /** Counts a failure on the row and returns the attempts. Required with `maxAttempts`. */
  failed?: (copy: Copy) => Promise<number>;
}

export type OutsideOutcome =
  | { status: "deleted" }
  | { status: "kept" | "given-up"; failure: string };

/** One ask. `context` names the copy in the give-up line, never by user input. */
export async function deleteOutside<Copy>(
  rule: OutsideDeletionRule,
  steps: OutsideDeletion<Copy>,
  copy: Copy,
  context: Record<string, unknown> = {},
): Promise<OutsideOutcome> {
  const answer = await steps.remove(copy);
  if (answer === "confirmed") {
    await steps.confirmed(copy);
    return { status: "deleted" };
  }
  if (rule.maxAttempts !== undefined) {
    if (!steps.failed) throw new Error(`${rule.what}: a rule of attempts counts each failure`);
    const attempts = await steps.failed(copy);
    if (attempts >= rule.maxAttempts) {
      gaveUpOutside(rule, { ...context, failure: answer.failure, attempts });
      return { status: "given-up", failure: answer.failure };
    }
  }
  return { status: "kept", failure: answer.failure };
}

/** A run's unconfirmed asks and the last failure. */
export interface KeptOutside {
  count: number;
  failure: string | null;
}

export function warnKeptOutside(rule: OutsideDeletionRule, kept: KeptOutside): void {
  if (kept.count > 0)
    log.warn("an outside deletion was not confirmed, asked again", {
      what: rule.what,
      count: kept.count,
      failure: kept.failure,
    });
}

/** Logs a give-up, attempts spent or window closed, as an error. */
export function gaveUpOutside(rule: OutsideDeletionRule, context: Record<string, unknown>): void {
  log.error("an outside deletion was never confirmed, and is left", {
    what: rule.what,
    ...context,
  });
}
