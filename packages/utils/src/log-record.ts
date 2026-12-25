import { redactFields } from "./redact";

/** One log line, built alike by every process so a log store parses them alike. */

export type Level = "debug" | "info" | "warn" | "error";
export const LEVEL_RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * A literal message: `log.info("job succeeded", { job })`, never a template.
 * Variable data then sits in fields, which are redacted by their names.
 */
export type Constant<M extends string> =
  // A literal makes a record with a key, which `{}` lacks. `string` and a
  // template's pattern make an index signature, which `{}` satisfies.
  // biome-ignore lint/complexity/noBannedTypes: `{}` is the empty record the test needs.
  {} extends Record<M, true> ? "a log message is a constant: what varies goes in its fields" : M;

export interface LogBase {
  /** `api`, `worker`, `web`, or a one-off command such as `migrate`. */
  service: string;
  env: string;
  release?: string;
}

const OWN_KEYS = ["service", "env", "release", "level", "time", "msg"] as const;

/** The record's own keys win, so a field named `level` or `msg` cannot pass for them. */
export function logRecord(
  level: Level,
  message: string,
  fields: Record<string, unknown>,
  base: LogBase,
): Record<string, unknown> {
  const own = Object.fromEntries(
    Object.entries(redactFields(fields)).filter(
      ([key]) => !(OWN_KEYS as readonly string[]).includes(key),
    ),
  );
  return {
    time: new Date().toISOString(),
    level,
    msg: message,
    service: base.service,
    env: base.env,
    ...(base.release ? { release: base.release } : {}),
    ...own,
  };
}

/** JSON for a log store, or a terminal-friendly line in development. */
export function logLine(record: Record<string, unknown>, json: boolean): string {
  if (json) return JSON.stringify(record);
  const { time, level, msg, service: _service, env: _env, release: _release, ...rest } = record;
  const fields = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : "";
  return `${String(time)} ${String(level).toUpperCase().padEnd(5)} ${String(msg)}${fields}`;
}
