import { describe, expect, it } from "bun:test";
import {
  CONSENT_COOKIE,
  CONSENT_RENEWAL_DAYS,
  CONSENT_VERSION,
  consentCookieName,
} from "@app/types";
import { analyticsConsented, consentCookieValue, consentOf, readConsent } from "../src/consent";
import { DAY } from "../src/time";

const NOW = Date.UTC(2026, 10, 20, 12);

describe("the consent's cookie", () => {
  it("reads back what it wrote", () => {
    const value = consentCookieValue({
      choice: "granted",
      version: CONSENT_VERSION,
      decidedAt: NOW,
    });
    expect(readConsent(value, NOW)).toEqual({
      choice: "granted",
      version: CONSENT_VERSION,
      decidedAt: NOW,
    });
  });

  it("asks again once six months passed, or under another banner's version", () => {
    const old = consentCookieValue({
      choice: "granted",
      version: CONSENT_VERSION,
      decidedAt: NOW - CONSENT_RENEWAL_DAYS * DAY - 1,
    });
    expect(readConsent(old, NOW)).toBeNull();
    const before = consentCookieValue({ choice: "granted", version: 0, decidedAt: NOW });
    expect(readConsent(before, NOW)).toBeNull();
    const later = consentCookieValue({
      choice: "granted",
      version: CONSENT_VERSION,
      decidedAt: NOW + DAY,
    });
    expect(readConsent(later, NOW)).toBeNull();
  });

  it("reads nothing as a choice but its own shape", () => {
    for (const value of [
      undefined,
      "",
      "granted",
      "yes.1.1",
      `granted.${CONSENT_VERSION}`,
      `granted.${CONSENT_VERSION}.abc`,
      `granted.${CONSENT_VERSION}.${NOW}.extra`,
      `granted.x.${NOW}`,
    ]) {
      expect(readConsent(value, NOW)).toBeNull();
    }
  });

  it("finds the cookie among a request's, and says whether analytics is consented", () => {
    const granted = consentCookieValue({
      choice: "granted",
      version: CONSENT_VERSION,
      decidedAt: NOW,
    });
    const denied = consentCookieValue({
      choice: "denied",
      version: CONSENT_VERSION,
      decidedAt: NOW,
    });
    const header = (value: string) => `a=1; ${CONSENT_COOKIE}=${value}; b.session_token=x`;
    expect(consentOf(header(granted), NOW, CONSENT_COOKIE)?.choice).toBe("granted");
    expect(analyticsConsented(header(granted), NOW, CONSENT_COOKIE)).toBe(true);
    expect(analyticsConsented(header(denied), NOW, CONSENT_COOKIE)).toBe(false);
    expect(analyticsConsented(null, NOW, CONSENT_COOKIE)).toBe(false);
    expect(analyticsConsented(`x${CONSENT_COOKIE}=${granted}`, NOW, CONSENT_COOKIE)).toBe(false);
  });

  it("is read under its production name alone in production, which no other host can set", () => {
    const granted = consentCookieValue({
      choice: "granted",
      version: CONSENT_VERSION,
      decidedAt: NOW,
    });
    const production = consentCookieName(true);
    expect(production).toBe("__Host-consent");
    expect(consentCookieName(false)).toBe(CONSENT_COOKIE);
    expect(consentOf(`${production}=${granted}`, NOW, production)?.choice).toBe("granted");
    // A sibling host's `consent` for the parent domain is no consent in production.
    expect(analyticsConsented(`${CONSENT_COOKIE}=${granted}`, NOW, production)).toBe(false);
  });
});
