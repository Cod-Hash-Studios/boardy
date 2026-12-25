import { describe, expect, it } from "bun:test";
import { describeError } from "../src/describe-error";

/**
 * The shape drizzle-orm builds. It sets no `name`, and setting one here would
 * give `fingerprint()` a distinction production does not have.
 */
function drizzleQueryError(statement: string, params: string, cause?: Error): Error {
  const error = new Error(`Failed query: ${statement}\nparams: ${params}`);
  error.stack = `Error: Failed query: ${statement}\nparams: ${params}\n    at queryWithCache (/app/node_modules/drizzle-orm/pg-core/session.js:41:19)\n    at async run (/app/src/db/client.ts:12:3)`;
  if (cause) error.cause = cause;
  return error;
}

const SESSION_LOOKUP = 'select * from "session" where "token" = $1';
const TOKEN = "yGf3sT0k3n.9d41c2b7e5a8"; // gitleaks:allow, a value made up for this test

describe("describeError", () => {
  it("keeps the statement and drops the bound parameters, in the message", () => {
    const report = describeError(drizzleQueryError(SESSION_LOOKUP, TOKEN));
    expect(report.error).toContain('select * from "session"');
    expect(String(report.error)).not.toContain(TOKEN);
    expect(String(report.error)).not.toContain("params:");
  });

  it("drops them from the stack too, which repeats the message", () => {
    const report = describeError(drizzleQueryError(SESSION_LOOKUP, TOKEN));
    expect(String(report.stack)).not.toContain(TOKEN);
    expect(String(report.stack)).not.toContain("params:");
    expect(String(report.stack)).toContain("at queryWithCache");
    expect(String(report.stack)).toContain("/app/src/db/client.ts");
  });

  it("reports the cause and its code, which is the actual failure", () => {
    const cause = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:5432"), {
      code: "ECONNREFUSED",
    });
    const report = describeError(drizzleQueryError(SESSION_LOOKUP, TOKEN, cause));
    // Without the cause, a dead database and a timeout would differ only in SQL text.
    expect(report.cause).toBe("connect ECONNREFUSED 10.0.0.5:5432");
    expect(report.causeCode).toBe("ECONNREFUSED");
  });

  it("leaves an ordinary error untouched", () => {
    const plain = new Error("something ordinary broke");
    const report = describeError(plain);
    expect(report.error).toBe("something ordinary broke");
    expect(report.stack).toContain("something ordinary broke");
    expect(report.cause).toBeUndefined();
  });

  it("handles a message with parameters and no stack frames after them", () => {
    // A message alone has no frame to stop at, and keeping everything would leak the lot.
    const error = new Error(`Failed query: ${SESSION_LOOKUP}\nparams: ${TOKEN}`);
    error.stack = undefined;
    const report = describeError(error);
    expect(String(report.error)).not.toContain(TOKEN);
    expect(report.stack).toBeUndefined();
  });

  it("describes something that is not an Error at all", () => {
    expect(describeError("a rejected string").error).toBe("a rejected string");
    expect(describeError({ nope: true }).error).toBe('{"nope":true}');
  });
});

describe("describeError on a database's error", () => {
  const refused = (fields: Record<string, unknown>) =>
    Object.assign(new Error('duplicate key value violates unique constraint "user_email_key"'), {
      detail: "Key (email)=(ada@example.com) already exists.",
      ...fields,
    });

  it("keeps its SQLSTATE, constraint and table, never its message nor its detail", () => {
    const report = describeError(
      refused({ code: "23505", constraint_name: "user_email_key", table_name: "user" }),
    );
    expect(report).toEqual({
      error: "database error",
      code: "23505",
      constraint: "user_email_key",
      table: "user",
      routine: undefined,
    });
  });

  it("reads node-postgres's field names too, and the same facts as a cause", () => {
    const cause = refused({
      code: "22P02",
      constraint: "c",
      table: "t",
      routine: "string_to_uuid",
    });
    const report = describeError(new Error("Failed query: select 1\nparams: x", { cause }));
    expect(JSON.stringify(report)).not.toContain("ada@example.com");
    expect(JSON.stringify(report)).not.toContain("duplicate key");
    expect(report.causeCode).toBe("22P02");
    expect(report.causeFacts).toEqual({
      code: "22P02",
      constraint: "c",
      table: "t",
      routine: "string_to_uuid",
    });
  });

  it("says why a connection was refused in a fixed sentence, never naming the database or role", () => {
    const refusal = (code: string, message: string) =>
      describeError(
        new Error("Failed query: select 1", { cause: Object.assign(new Error(message), { code }) }),
      );
    const missing = refusal("3D000", 'database "secret_db" does not exist');
    expect(missing.cause).toContain("does not exist");
    expect(missing.causeCode).toBe("3D000");
    expect(refusal("28P01", 'password authentication failed for user "ada"').cause).toContain(
      "password",
    );
    expect(refusal("28000", 'role "ada" does not exist').cause).toContain("role");
    expect(refusal("08006", "connection to 10.0.0.7 lost").cause).toContain("host and port");
    const said = JSON.stringify(
      ["3D000", "28P01", "28000", "08006"].map((code) => refusal(code, "secret_db ada 10.0.0.7")),
    );
    for (const value of ["secret_db", "ada", "10.0.0.7"]) expect(said).not.toContain(value);
  });

  it("never throws on a thrown value JSON cannot hold", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(describeError(cycle).error).toBe("[object Object]");
    expect(describeError(10n).error).toBe("[object BigInt]");
    expect(describeError(undefined).error).toBe("undefined");
  });
});
