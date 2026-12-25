import { log } from "../common/logger";
import { reportError } from "../common/observability";
import { env } from "../config/env";
import { closeDb } from "../db/client";
import { ensureReviewAccount } from "../modules/auth";

/**
 * Makes the app stores' review account, by hand before a review. Needs the three `REVIEW_ACCOUNT_*` variables.
 * Run again, it makes only what is missing.
 *
 *   bun run db:review-account            # dev, from apps/api
 *   bun dist/jobs/review-account.js      # production bundle
 */
try {
  if (!env.reviewAccount)
    throw new Error("REVIEW_ACCOUNT_EMAIL, REVIEW_ACCOUNT_CODE and REVIEW_ACCOUNT_UNTIL are unset");
  const id = await ensureReviewAccount(env.reviewAccount.email);
  log.info("the review account is ready", {
    userId: id,
    until: env.reviewAccount.until.toISOString(),
  });
} catch (error) {
  reportError("the review account was not made", error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
