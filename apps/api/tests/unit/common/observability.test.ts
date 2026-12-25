import { describe, expect, it } from "bun:test";
import { fingerprint } from "../../../src/common/observability";

/**
 * Drizzle's `DrizzleQueryError` sets no `name`, so a real one reports `"Error"`. A name here
 * would give `fingerprint()` a distinction production lacks.
 */
function drizzleQueryError(statement: string, params: string, cause?: Error): Error {
  const error = new Error(`Failed query: ${statement}\nparams: ${params}`);
  error.stack = `Error: Failed query: ${statement}\nparams: ${params}\n    at queryWithCache (/app/node_modules/drizzle-orm/pg-core/session.js:41:19)\n    at async run (/app/src/db/client.ts:12:3)`;
  if (cause) error.cause = cause;
  return error;
}

/** A key that changes per occurrence splits one bug apart. One that never changes merges every bug. */
describe("fingerprint", () => {
  /** A path the repository lacks: the stack is only a string, and this survives the example's removal. */
  function raise(message: string): Error {
    const error = new Error(message);
    error.stack = `Error: ${message}\n    at handler (/app/src/modules/orders/service.ts:44:9)\n    at dispatch (/app/node_modules/hono/dist/compose.js:22:23)`;
    return error;
  }

  it("is stable across two occurrences of the same fault", () => {
    // The messages carry ids, so the key must not be built from them.
    expect(fingerprint(raise("row 3f2a not found"))).toBe(fingerprint(raise("row 91bc not found")));
  });

  it("separates two faults raised from different places", () => {
    const other = new Error("boom");
    other.stack =
      "Error: boom\n    at handler (/app/src/modules/users/routes.ts:12:5)\n    at dispatch (/app/node_modules/hono/dist/compose.js:22:23)";
    expect(fingerprint(raise("x"))).not.toBe(fingerprint(other));
  });

  it("separates two drivers' failures by the cause's code", () => {
    // Both surface through the same query helper, so only `cause.code` tells a unique
    // violation from a connection failure.
    const conflict = drizzleQueryError(
      "insert into x",
      "[]",
      Object.assign(new Error("dup"), { code: "23505" }),
    );
    const down = drizzleQueryError(
      "insert into x",
      "[]",
      Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
    );
    expect(fingerprint(conflict)).not.toBe(fingerprint(down));
  });
});
