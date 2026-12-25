import { expect, it } from "bun:test";
import { releaseOf } from "../src/release";

const FEED = "provider: generic\nurl: https://board.example.com/desktop-app\n";
const published = (by: string) => `${FEED}publisherName:\n  - ${JSON.stringify(by)}\n`;

it("a build that says nothing of its updates is unsigned, and is never replaced", () => {
  for (const platform of ["darwin", "win32"] as const) {
    expect(releaseOf(null, platform)).toBe("unsigned");
    expect(releaseOf("", platform)).toBe("unsigned");
    expect(releaseOf("provider: generic\n", platform)).toBe("unsigned");
  }
});

it("on Windows, a build that names no publisher could not tell a forged update", () => {
  expect(releaseOf(FEED, "win32")).toBe("unsigned");
  expect(releaseOf(`${FEED}publisherName: []\n`, "win32")).toBe("unsigned");
  expect(releaseOf(published("CN=Example Ltd, O=Example Ltd, C=GB"), "win32")).toBe("signed");
  // Another firm may bear the same name.
  expect(releaseOf(published("Example Ltd"), "win32")).toBe("unsigned");
  // macOS compares the signatures by itself.
  expect(releaseOf(FEED, "darwin")).toBe("signed");
});
