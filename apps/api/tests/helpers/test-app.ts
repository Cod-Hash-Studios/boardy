/**
 * The real application, with request logging off unless a test asks. An
 * undocumented `AppError` or a success its schema refuses answers 500, so the test fails.
 */

import { createApp } from "../../src/app";

export function createTestApp({
  parseAnswers = true,
  logger = false,
}: {
  parseAnswers?: boolean;
  logger?: boolean;
} = {}) {
  return createApp({ logger, refuseUndocumentedCodes: true, parseAnswers });
}
