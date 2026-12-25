import { describe, expect, it } from "bun:test";
import { openMigrationSession } from "../../../src/db/migration-session";

describe("openMigrationSession", () => {
  it("keeps one connection for the whole run, which no lifetime or idle timer recycles", async () => {
    // postgres.js connects on the first statement, so nothing is reached here.
    const session = openMigrationSession({
      url: "postgres://migrator@127.0.0.1:1/none",
      ssl: false,
      applicationName: "unit",
    });
    try {
      // Its default lifetime is a random 30 to 60 minutes, after which a new
      // connection holding no lock would carry on.
      expect(session.sql.options).toMatchObject({ max: 1, max_lifetime: 0, idle_timeout: 0 });
    } finally {
      await session.end();
    }
  });
});
