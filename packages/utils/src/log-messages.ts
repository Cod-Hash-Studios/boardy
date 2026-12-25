/**
 * Messages that alerts and monitors match on. The code writes them from here,
 * and the log contract publishes them, so a rule can never drift from the line.
 */
export const LOG_MESSAGES = {
  /** `service` tells the API's from the web proxy's. */
  request: "request",
  /** No run succeeded within twice the period. Logged once per lapse, at `error`. */
  jobOverdue: "job overdue",
  /** At `info`. */
  jobBackOnSchedule: "job back on schedule",
  /** Every attempt failed. Logged once, at `error`. */
  jobFailed: "job failed",
  /** Behind a 500, at `error`. */
  unhandledError: "unhandled error",
  /** Sent after the response, such as a sign-in code, so the caller never sees the failure. At `error`. */
  accountEmailFailed: "an account email failed",
} as const;
