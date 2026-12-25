import { describe, expect, it } from "bun:test";
import { e2eDatabaseUrl } from "../e2e/database-url";

const DEV = "postgres://app:secret@localhost:5432/app";
const E2E = "postgres://app:secret@localhost:5432/app_e2e_1a2b3c4d";

describe("the end-to-end suite's database", () => {
  it("is the one test:e2e derived for this worktree", () => {
    expect(e2eDatabaseUrl({ E2E_DATABASE_URL: E2E, DATABASE_URL: DEV })).toBe(E2E);
  });

  it("is refused when it is not set", () => {
    expect(() => e2eDatabaseUrl({ DATABASE_URL: DEV })).toThrow("E2E_DATABASE_URL is not set");
  });

  it("is refused when it is the dev database, or names no worktree", () => {
    expect(() => e2eDatabaseUrl({ E2E_DATABASE_URL: DEV, DATABASE_URL: DEV })).toThrow(
      "must name an end-to-end database",
    );
    expect(() => e2eDatabaseUrl({ E2E_DATABASE_URL: E2E, DATABASE_URL: E2E })).toThrow(
      "names the dev database",
    );
    expect(() =>
      e2eDatabaseUrl({ E2E_DATABASE_URL: "postgres://localhost/app_e2e", DATABASE_URL: DEV }),
    ).toThrow("must name an end-to-end database");
  });
});
