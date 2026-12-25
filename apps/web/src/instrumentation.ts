import type { Instrumentation } from "next";

/** Runs at server boot, not during `next build`, so a bad deployment fails at once. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { serverEnv } = await import("@/config/env");
  const env = serverEnv();
  // Next installed its `SIGTERM` listener before it loaded this file, so it is the one delayed.
  const { delayStop } = await import("@/lib/drain");
  delayStop(env.SHUTDOWN_DRAIN_MS);
  const { startServerTracker } = await import("@/lib/error-tracker");
  startServerTracker(env.API_URL);
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const { reportRequestError } = await import("@/lib/observability");
  reportRequestError(error, request, context);
};
