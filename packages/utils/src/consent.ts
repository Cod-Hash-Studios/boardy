import {
  CONSENT_CHOICES,
  CONSENT_RENEWAL_DAYS,
  CONSENT_VERSION,
  type Consent,
  type ConsentChoice,
} from "@app/types";
import { DAY } from "./time";

/**
 * The consent cookie is `<choice>.<version>.<decided at, ms>`, which no
 * `Cookie` header separator can break. Both apps read it only through these functions.
 */

export function consentCookieValue(consent: Consent): string {
  return `${consent.choice}.${consent.version}.${consent.decidedAt}`;
}

const SHAPE = /^([a-z]+)\.(\d{1,6})\.(\d{1,16})$/;

/** `null` means ask again: no choice, another banner version, a future date, or too old. */
export function readConsent(value: string | undefined | null, now: number): Consent | null {
  const match = value ? SHAPE.exec(value) : null;
  if (!match) return null;
  const [, choice = "", version = "", decidedAt = ""] = match;
  if (!(CONSENT_CHOICES as readonly string[]).includes(choice)) return null;
  const consent = {
    choice: choice as ConsentChoice,
    version: Number(version),
    decidedAt: Number(decidedAt),
  };
  if (consent.version !== CONSENT_VERSION) return null;
  if (consent.decidedAt > now || now - consent.decidedAt > CONSENT_RENEWAL_DAYS * DAY) return null;
  return consent;
}

export function consentOf(
  cookieHeader: string | null | undefined,
  now: number,
  name: string,
): Consent | null {
  for (const pair of (cookieHeader ?? "").split(";")) {
    const at = pair.indexOf("=");
    if (at !== -1 && pair.slice(0, at).trim() === name)
      return readConsent(pair.slice(at + 1).trim(), now);
  }
  return null;
}

/**
 * Without consent, an analytics event names no person. The statistics read
 * `consentOf()` instead, because their exempt audience counts people never asked.
 */
export function analyticsConsented(
  cookieHeader: string | null | undefined,
  now: number,
  name: string,
): boolean {
  return consentOf(cookieHeader, now, name)?.choice === "granted";
}
