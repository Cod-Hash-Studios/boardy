import { AsyncLocalStorage } from "node:async_hooks";
import type { MiddlewareHandler } from "hono";
import { activeTraceId } from "../integrations/sentry";
import type { HonoEnv } from "../types";
import { runningAttempt, runningJob } from "./job-context";

/**
 * The fields every log line of a unit of work carries without the call site
 * passing them: the request's ids, the job's run, the trace. A call site's
 * own fields win.
 *
 * The request's context is read lazily, so the identity the auth middleware
 * resolves later is on every line after it.
 */

export type LogFields = Record<string, unknown>;

const scopes = new AsyncLocalStorage<() => LogFields>();

/** The async context at load, with every `AsyncLocalStorage` empty. */
const atLoad = AsyncLocalStorage.snapshot();

/**
 * Runs `work` outside any unit of work. Open anything process-long here, such
 * as a connection or a timer. Opened inside the first request that needs it,
 * it would log under that request's context forever.
 */
export function outsideAnyWork<T>(work: () => T): T {
  return atLoad(work);
}

/** Adds `fields` to every line `work` writes, across its awaits. */
export function withLogContext<T>(fields: () => LogFields, work: () => T): T {
  return scopes.run(fields, work);
}

/** The current work's fields, `{}` outside any. */
export function logContext(): LogFields {
  const job = runningJob();
  const traceId = activeTraceId();
  return {
    ...definedOnly(scopes.getStore()?.() ?? {}),
    ...(job ? { job } : {}),
    ...(runningAttempt() ?? {}),
    ...(traceId ? { traceId } : {}),
  };
}

/** Picked from `HonoEnv`, so a rename there fails the typecheck here. */
type IdentifiedRequest = {
  Variables: Pick<HonoEnv["Variables"], "requestId" | "user" | "organizationId">;
};

/** The request's context, read when each line is written. */
export function requestLogContext(): MiddlewareHandler<IdentifiedRequest> {
  return (c, next) =>
    withLogContext(
      () => ({
        requestId: c.get("requestId"),
        userId: c.get("user")?.id,
        organizationId: c.get("organizationId"),
      }),
      next,
    );
}

function definedOnly(fields: LogFields): LogFields {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}
