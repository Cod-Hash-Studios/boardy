import { describe, expect, it } from "bun:test";
import { localeCookieFor } from "@/i18n/routing";

describe("next-intl's locale cookie", () => {
  it("is Secure in production, its name and SameSite kept", () => {
    expect(localeCookieFor(true)).toEqual({ name: "NEXT_LOCALE", sameSite: "lax", secure: true });
  });

  it("names no secure key outside production, which next-intl would write as Secure whatever its value", () => {
    // `syncLocaleCookie()` writes `secure: false` as `Secure`, which an http host other than localhost drops.
    const cookie = localeCookieFor(false);
    expect(cookie).toEqual({ name: "NEXT_LOCALE", sameSite: "lax" });
    expect("secure" in cookie).toBe(false);
  });
});
