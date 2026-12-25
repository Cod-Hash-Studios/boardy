import { defineConfig } from "@playwright/test";

/** What the app costs, against a product that runs (`bun run measure`): figures, never a gate. */
export default defineConfig({
  testDir: ".",
  testMatch: "measures.ts",
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: "line",
  outputDir: "../test-results",
});
