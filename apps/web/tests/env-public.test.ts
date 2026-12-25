import { afterEach, describe, expect, it } from "bun:test";

/** The module reads the environment once on load, so each case loads a fresh copy. */
const original = process.env.NEXT_PUBLIC_APP_URL;

async function appUrlFor(value: string): Promise<string> {
  process.env.NEXT_PUBLIC_APP_URL = value;
  const { publicEnv } = await import(`../src/config/env.public.ts?case=${crypto.randomUUID()}`);
  return publicEnv.appUrl;
}

afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = original;
});

describe("the public app URL", () => {
  it("drops the trailing slashes it was given", async () => {
    expect(await appUrlFor("https://app.example.test/")).toBe("https://app.example.test");
    expect(await appUrlFor("https://app.example.test//")).toBe("https://app.example.test");
  });

  it("keeps a URL that has none", async () => {
    expect(await appUrlFor("https://app.example.test")).toBe("https://app.example.test");
  });
});
