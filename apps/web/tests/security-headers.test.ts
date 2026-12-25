import { describe, expect, it } from "bun:test";
import { DAY, secondsOf } from "@app/utils/time";
import { holdsToHttps, securityHeaders } from "@/config/security-headers";

describe("the security headers", () => {
  const headerOf = (httpsOnly: boolean, key: string) =>
    securityHeaders(httpsOnly).find((header) => header.key === key)?.value;

  it("hold every response to HTTPS for a year at least on an https origin (ASVS 5.0, 3.4.1)", () => {
    const hsts = headerOf(true, "Strict-Transport-Security") ?? "";
    const maxAge = Number(/max-age=(\d+)/.exec(hsts)?.[1] ?? 0);
    expect(maxAge).toBeGreaterThanOrEqual(secondsOf(365 * DAY));
    expect(hsts).toContain("includeSubDomains");
  });

  it("send no HSTS on an http origin, which a browser would keep for localhost", () => {
    expect(headerOf(false, "Strict-Transport-Security")).toBeUndefined();
    expect(headerOf(false, "X-Content-Type-Options")).toBe("nosniff");
  });
});

/** HSTS and `upgrade-insecure-requests`. */
describe("holdsToHttps", () => {
  it("holds a production build served on an https origin", () => {
    expect(holdsToHttps("https://app.example.test", true)).toBe(true);
  });

  it("never holds a production build served over http on the loopback (the preview, the end-to-end suite)", () => {
    expect(holdsToHttps("http://localhost:3240", true)).toBe(false);
    expect(holdsToHttps("http://127.0.0.1:3240", true)).toBe(false);
  });

  it("never holds development, whatever its origin", () => {
    expect(holdsToHttps("https://app.example.test", false)).toBe(false);
  });
});
