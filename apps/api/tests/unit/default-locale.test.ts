import { describe, expect, it } from "bun:test";
import { DEFAULT_LOCALE } from "@app/types";
import { getTableConfig } from "drizzle-orm/pg-core";
import { parseEnv } from "../../src/config/env";
import { user } from "../../src/db/schema";

/** Changing the default language is one line, plus the migration `check:migrations` asks for. */
describe("the default locale", () => {
  it("is the email fallback when nothing better is known", () => {
    const env = parseEnv({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/app",
      BETTER_AUTH_SECRET: "change-me-to-a-64-char-secret-change-me-to-a-64-char-secret",
      BETTER_AUTH_URL: "http://localhost:3000",
    });
    expect(env.DEFAULT_EMAIL_LOCALE).toBe(DEFAULT_LOCALE);
  });

  it("is a new user's stored locale", () => {
    const column = getTableConfig(user).columns.find((c) => c.name === "locale");
    expect(column?.default).toBe(DEFAULT_LOCALE);
  });
});
