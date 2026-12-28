import { defineConfig } from "@playwright/test";

/** The app itself, with no window shown (`bun run test:journey`). */
export default defineConfig({
  testDir: ".",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: "list",
  outputDir: "../test-results",
  // Each test runs a whole copy of the app: kept, a green run would leave gigabytes behind.
  preserveOutput: "failures-only",
});
