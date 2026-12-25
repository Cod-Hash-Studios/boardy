import { describe, expect, it } from "bun:test";
import { NextURL } from "next/dist/server/web/next-url";
import { nextDevArgs } from "../scripts/dev";

describe("the web's dev server", () => {
  it("listens on the loopback alone while a fixed sign-in code is set, by a name Next keeps", () => {
    const args = nextDevArgs({ WEB_PORT: "3010", AUTH_TEST_OTP: "123456" });
    expect(args).toEqual([
      "next",
      "dev",
      "--turbopack",
      "--port",
      "3010",
      "--hostname",
      "localhost",
    ]);
    expect(new NextURL("http://localhost:3010/fr").hostname).toBe("localhost");
  });

  it("listens as Next does without one", () => {
    expect(nextDevArgs({})).not.toContain("--hostname");
    expect(nextDevArgs({})).toContain("3000");
  });
});
