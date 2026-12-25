import { redactText } from "./redact";

/*
 * What both apps log about an error, written once so neither drifts. An
 * error's text is the only free text a record holds, so it all passes
 * `redactText()` here.
 */

/**
 * Removes the `params:` block Drizzle writes after the statement. It runs on
 * the stack too, because a stack begins with the whole message.
 */
function stripBoundParams(text: string): string {
  // Without a stack frame to stop at, the block runs to the end.
  const withFrames = text.replace(/\nparams:[\s\S]*?(?=\n\s+at )/, "");
  return withFrames === text ? (text.split("\nparams:")[0] ?? text) : withFrames;
}

/** Falls back to the object tag on a cycle or a `BigInt`, so describing a fault never throws. */
function textOf(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/**
 * `DrizzleQueryError`'s message carries the bound parameters, such as the
 * bearer token of a session lookup. The statement is kept and the parameters dropped.
 */
export function describeError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) {
    return { error: redactText(typeof error === "string" ? error : textOf(error)) };
  }
  if (isDatabaseError(error)) return databaseFacts(error, "error");
  const cause = error.cause;
  const causeError = cause instanceof Error ? cause : undefined;
  return {
    error: redactText(stripBoundParams(error.message)),
    name: error.name,
    // fetch, Next and Drizzle all put the underlying failure in `cause`.
    ...(causeError
      ? isDatabaseError(causeError)
        ? databaseFacts(causeError, "cause")
        : {
            cause: redactText(causeError.message),
            causeCode: (causeError as { code?: unknown }).code,
          }
      : {}),
    ...(error.stack ? { stack: redactText(stripBoundParams(error.stack)) } : {}),
  };
}

function isDatabaseError(error: Error): boolean {
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code);
}

/**
 * A connection's refusals quote no row, but their message names the database or the role, so each
 * class gets a fixed sentence instead: the reader learns the cause, the record holds no value.
 */
function connectionRefusal(code: string | undefined): string | undefined {
  if (code === "3D000")
    return "the database the connection URL names does not exist: create it, or name one that does";
  if (code === "28P01") return "the database refused the connection URL's password";
  if (code === "28000") return "the database refused the connection URL's role";
  if (code?.startsWith("08"))
    return "the connection to the database failed: check the server is up and the URL's host and port";
  return undefined;
}

/**
 * Never the message nor the detail, which may quote the refused value, as in
 * `Key (email)=(…) already exists`. postgres.js and node-postgres name the fields differently.
 */
function databaseFacts(error: Error, as: "error" | "cause"): Record<string, unknown> {
  const fields = error as {
    code?: string;
    constraint_name?: string;
    constraint?: string;
    table_name?: string;
    table?: string;
    routine?: string;
  };
  const facts = {
    code: fields.code,
    constraint: fields.constraint_name ?? fields.constraint,
    table: fields.table_name ?? fields.table,
    routine: fields.routine,
  };
  const said = connectionRefusal(facts.code) ?? "database error";
  return as === "cause"
    ? { cause: said, causeCode: facts.code, causeFacts: facts }
    : { error: said, ...facts };
}
