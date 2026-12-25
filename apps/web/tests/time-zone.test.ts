import { describe, expect, it } from "bun:test";
import { timeZoneCookie } from "@/i18n/time-zone";

describe("the time-zone cookie", () => {
  it("is Secure on a page served over https", () => {
    expect(timeZoneCookie("Europe/Paris", "https:")).toBe(
      "tz=Europe%2FParis; Path=/; Max-Age=31536000; SameSite=Lax; Secure",
    );
  });

  it("is not on http, where the browser would refuse it", () => {
    // The control: local development runs on http.
    expect(timeZoneCookie("Europe/Paris", "http:")).not.toContain("Secure");
  });
});
