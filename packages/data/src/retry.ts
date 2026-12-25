import type { ErrorCode } from "@app/types";
import { ApiRequestError } from "./api-client";

/** A minute's budget at most: a longer wait is said to the person, never sat through. */
const LONGEST_SECONDS = 60;

/**
 * A write the API refused before doing anything, with the wait it asks for in its `Retry-After`,
 * sent again after that wait, three tries in all: a restore or a purge the database aborted for a
 * lock (503), an upload past what a person sends in a minute (429).
 */
export async function afterItsWait<T>(
  code: Extract<ErrorCode, "SERVICE_UNAVAILABLE" | "RATE_LIMITED">,
  act: () => Promise<T>,
): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await act();
    } catch (error) {
      const wait =
        error instanceof ApiRequestError && error.code === code
          ? error.retryAfterSeconds
          : undefined;
      if (wait === undefined || wait > LONGEST_SECONDS || tries >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    }
  }
}
