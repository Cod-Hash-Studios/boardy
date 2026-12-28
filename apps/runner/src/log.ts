import { type Constant, type Level, logLine, logRecord } from "@app/utils/log-record";

/** What this process says of itself: never a person, a word of theirs, nor what a program printed. */
export function log<M extends string>(
  level: Level,
  message: Constant<M>,
  fields: Record<string, unknown> = {},
): void {
  const env = process.env.NODE_ENV ?? "development";
  const line = logLine(
    logRecord(level, message, fields, { service: "runner", env }),
    env === "production",
  );
  if (level === "error") console.error(line);
  else console.log(line);
}
