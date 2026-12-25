import { LOG_MESSAGES } from "@app/utils/log-messages";
import { log } from "../../common/logger";
import { reportError } from "../../common/observability";

/** Tasks held until they settle, so a stop waits for them rather than exit with one half done. */
export interface BackgroundTasks {
  track(task: Promise<unknown>): void;
  /** Waits at most `ms`. Returns how many were still running, and logs it. */
  settle(ms: number): Promise<number>;
}

export function createBackgroundTasks(): BackgroundTasks {
  const pending = new Set<Promise<void>>();
  return {
    track(task) {
      const held: Promise<void> = task.then(
        () => undefined,
        (error: unknown) => reportError(LOG_MESSAGES.accountEmailFailed, error),
      );
      pending.add(held);
      void held.finally(() => pending.delete(held));
    },
    async settle(ms) {
      if (pending.size === 0) return 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const gaveUp = new Promise<"gave up">((resolve) => {
        timer = setTimeout(() => resolve("gave up"), ms);
      });
      const outcome = await Promise.race([Promise.allSettled([...pending]), gaveUp]);
      clearTimeout(timer);
      if (outcome !== "gave up") return 0;
      log.warn("the stop ended with account emails still sending", {
        left: pending.size,
        ms,
      });
      return pending.size;
    },
  };
}

/** Better Auth's after-answer emails, which the API's stop waits for before the pool closes. */
const authEmails = createBackgroundTasks();

export const trackBackgroundTask = (task: Promise<unknown>): void => authEmails.track(task);
export const settleBackgroundTasks = (ms: number): Promise<number> => authEmails.settle(ms);
