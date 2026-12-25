import { defineConfig } from "@playwright/test";

/**
 * The board's bench, apart from the end-to-end suite: no API, no database, no
 * account, one worker, so nothing else shares the machine while it measures.
 *
 *   cd apps/web && BOARD_BENCH=1 bunx playwright test -c e2e/perf/playwright.config.ts
 *
 * Never in a visible window, which would take the screen and the focus of who works on the machine:
 * Chrome itself, headless. No display paces it, so what it measures less well is what a display
 * does: a refresh over 60 Hz, a frame shown late, the compositor's dropped frames, the cost on the
 * graphics card. The pixels drawn, the main thread's time and the delays between two events hold.
 * The figures of a real window are the build server's to give.
 *
 * Measure on mains power: on a low battery macOS holds Chrome at 30 frames a second.
 */
export default defineConfig({
  testDir: ".",
  testMatch: /\.bench\.spec\.ts$/,
  // That one edits a board of the app: it runs with the end-to-end suite's servers.
  testIgnore: /edit\.bench\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: "list",
  timeout: 180_000,
  use: {
    // The build server has Playwright's Chromium alone, and runs what compares, never what tells.
    channel: process.env.CI ? undefined : "chrome",
    headless: true,
    // The browser's own density, never one Playwright emulates: emulated without a window, a
    // sandboxed frame is painted at half its size and misses the pointer (Chrome 159).
    viewport: null,
    launchOptions: {
      args: [
        "--force-device-scale-factor=2",
        // Without a window, Chrome gives WebGPU only when asked to.
        "--enable-unsafe-webgpu",
        // 900 px of page, under the 87 of the window's own bars.
        "--window-size=1440,987",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--hide-scrollbars",
      ],
    },
  },
});
