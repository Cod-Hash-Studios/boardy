import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import { parseServerEnv } from "@/config/env";

/** Held to the API's bar (`mintedSecret()`, `@app/utils/secrets`). */
describe("the monitor' token and key on the web", () => {
  const prod = { NODE_ENV: "production", API_URL: "http://api.internal:3001" };
  const strong = "Zr8Kq2vW9xLm4TnB7yHs3cJd6fGp1aQe5uRk0oXi8wVb2nMz7lYt4hCj9gFs3dEp";

  for (const name of ["MONITOR_TOKEN", "MONITOR_STATS_KEY"] as const) {
    it(`refuses ${name} a placeholder or a short one in production, and takes a strong one`, () => {
      expect(parseServerEnv({ ...prod, [name]: strong })[name]).toBe(strong);
      expect(parseServerEnv(prod)[name]).toBeUndefined();
      for (const weak of [`change-me-${"a1".repeat(30)}`, "x".repeat(64), strong.slice(0, 40)])
        expect(() => parseServerEnv({ ...prod, [name]: weak })).toThrow(new RegExp(name));
    });

    it(`takes ${name} of 32 characters or more outside production`, () => {
      expect(parseServerEnv({ [name]: "m".repeat(32) })[name]).toBe("m".repeat(32));
      expect(() => parseServerEnv({ [name]: "m".repeat(31) })).toThrow(new RegExp(name));
    });
  }
});

describe("the native app's identifiers on the web", () => {
  const appId = "ABCDE12345.com.example.app";
  const sha = Array.from({ length: 32 }, (_, i) => (i * 7 + 16).toString(16).toUpperCase()).join(
    ":",
  );
  const android = { MOBILE_ANDROID_PACKAGE: "com.example.app", MOBILE_ANDROID_CERT_SHA256: sha };

  it("takes a list of app ids, and the package with its fingerprints, upper case", () => {
    const env = parseServerEnv({
      MOBILE_IOS_APP_IDS: `${appId}, ABCDE12345.com.example.app.preview`,
      MOBILE_ANDROID_PACKAGE: "com.example.app",
      MOBILE_ANDROID_CERT_SHA256: `${sha.toLowerCase()},${sha}`,
    });
    expect(env.MOBILE_IOS_APP_IDS).toEqual([appId, "ABCDE12345.com.example.app.preview"]);
    expect(env.MOBILE_ANDROID_CERT_SHA256).toEqual([sha, sha]);
    expect(parseServerEnv({}).MOBILE_IOS_APP_IDS).toBeUndefined();
  });

  it("refuses an app id or a fingerprint in any other form, by a generator of spellings", () => {
    const wrongIds = fc.oneof(
      fc.constant(appId.toLowerCase()),
      fc.constant(`ABCDE1234.${appId.slice(11)}`),
      fc.constant(`ABCDE123456.${appId.slice(11)}`),
      fc.constant("ABCDE12345"),
      fc.constant("ABCDE12345."),
      fc.constant("com.example.app"),
      fc.constant(`ABCDE12345.com..app`),
      fc.constant(`ABCDE12345.com.example.app/`),
      fc.constant(`ABCDE12345 .com.example.app`),
    );
    const bytes = (count: number) =>
      fc
        .array(fc.integer({ min: 0, max: 255 }), { minLength: count, maxLength: count })
        .map((all) => all.map((b) => b.toString(16).padStart(2, "0").toUpperCase()));
    const wrongShas = fc.oneof(
      bytes(20).map((b) => b.join(":")),
      bytes(31).map((b) => b.join(":")),
      bytes(33).map((b) => b.join(":")),
      bytes(32).map((b) => b.join("")),
      bytes(32).map((b) => b.join("-")),
      bytes(32).map((b) => `${b.join(":")}:`),
      bytes(32).map((b) => b.join(":").replace(/^./, "G")),
    );
    fc.assert(
      fc.property(wrongIds, (id) => {
        expect(() => parseServerEnv({ MOBILE_IOS_APP_IDS: id })).toThrow(/MOBILE_IOS_APP_IDS/);
      }),
      { seed: 10, numRuns: 50 },
    );
    fc.assert(
      fc.property(wrongShas, (wrong) => {
        expect(() => parseServerEnv({ ...android, MOBILE_ANDROID_CERT_SHA256: wrong })).toThrow(
          /MOBILE_ANDROID_CERT_SHA256/,
        );
      }),
      { seed: 10, numRuns: 100 },
    );
  });

  it("refuses the package without its fingerprints, and the reverse", () => {
    expect(() => parseServerEnv({ MOBILE_ANDROID_PACKAGE: "com.example.app" })).toThrow(
      /MOBILE_ANDROID_CERT_SHA256/,
    );
    expect(() => parseServerEnv({ MOBILE_ANDROID_CERT_SHA256: sha })).toThrow(
      /MOBILE_ANDROID_PACKAGE/,
    );
    expect(() => parseServerEnv({ ...android, MOBILE_ANDROID_PACKAGE: "example" })).toThrow(
      /MOBILE_ANDROID_PACKAGE/,
    );
  });
});
