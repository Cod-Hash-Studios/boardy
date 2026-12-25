import type { ErrorCode } from "@app/types";
import { accessLevel } from "@app/utils/access-log";
import { LOG_MESSAGES } from "@app/utils/log-messages";
import {
  type Constant,
  LEVEL_RANK,
  type Level,
  logLine,
  logRecord as recordOf,
} from "@app/utils/log-record";
import { processRequests } from "@app/utils/request-tally";
import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
import { env } from "../config/env";
import { logContext } from "./log-context";

/**
 * Structured logging: JSON lines in production, readable lines in
 * development. Messages are constants and what varies goes in fields, which
 * are redacted by name. The access line never writes a query or a body,
 * where OAuth codes, tokens and emails travel.
 */

type Fields = Record<string, unknown>;

/**
 * The process name, from the entrypoint: `index` and `start` are `api`, the
 * others keep their name. Read from the entrypoint, so lines written while
 * modules load name it too.
 */
export function serviceOf(entrypoint: string): string {
  const name =
    entrypoint
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.[^.]+$/, "") ?? "";
  return name === "index" || name === "start" || name === "" ? "api" : name;
}

const service = serviceOf(Bun.main);

/** The work's context, overridden by the call site's fields, on the process's base. */
export function logRecord(level: Level, message: string, fields: Fields = {}): Fields {
  return recordOf(
    level,
    message,
    { ...logContext(), ...fields },
    {
      service,
      env: env.deployment,
      release: env.RELEASE,
    },
  );
}

function emit(level: Level, message: string, fields: Fields = {}): void {
  if (LEVEL_RANK[level] < LEVEL_RANK[env.LOG_LEVEL]) return;
  const line = logLine(logRecord(level, message, fields), env.isProduction);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

type Write = <M extends string>(message: Constant<M>, fields?: Fields) => void;

export const log: Record<Level, Write> = {
  debug: (message, fields) => emit("debug", message, fields),
  info: (message, fields) => emit("info", message, fields),
  warn: (message, fields) => emit("warn", message, fields),
  error: (message, fields) => emit("error", message, fields),
};

/** The context variable `problem()` names a refusal's code in, for the access line. */
export const PROBLEM_CODE = "problemCode";

/** Paths that would only add noise at `info` level. */
const QUIET_PATHS = new Set(["/health", "/health/live", "/health/ready", "/internal/metrics"]);

/**
 * One access line per answered request, without its query. Health probes
 * log at `debug` and are not counted in the metrics' `requests`.
 */
export function requestLogger(): MiddlewareHandler {
  return async (c, next) => {
    const start = performance.now();
    await next();
    const durationMs = Math.round(performance.now() - start);
    const path = c.req.path;
    const code = c.get(PROBLEM_CODE) as ErrorCode | undefined;
    const fields = {
      method: c.req.method,
      route: routePath(c),
      path,
      status: c.res.status,
      ...(code ? { code } : {}),
      durationMs,
    };
    const quiet = QUIET_PATHS.has(path);
    // The metrics' `requests`, probes left out.
    if (!quiet) processRequests.note(c.res.status, durationMs);
    const level: Level = quiet && c.res.status < 500 ? "debug" : accessLevel(c.res.status);
    emit(level, LOG_MESSAGES.request, fields);
  };
}
