import { timingSafeEqual } from "node:crypto";

/**
 * The one home of secret rules and secret comparison for both apps. A
 * comparison is never written with `===`, which answers sooner the sooner two
 * values differ.
 */

/** Production asks 64 (`weakSecret()`). */
export const MINTED_SECRET_MIN_LENGTH = 32;

const PLACEHOLDER_WORDS = /change-?me|example|secret|password|placeholder|your[-_]|xxx/i;

/**
 * Reads the raw value only. A run of digits or a key's decoded bytes occur in
 * random secrets by chance, so reading them would refuse real ones.
 */
export function placeholder(value: string): boolean {
  const body = value.startsWith("whsec_") ? value.slice("whsec_".length) : value;
  return PLACEHOLDER_WORDS.test(value) || /^(.)\1*=*$/.test(body);
}

/** Below the production bar for a secret that signs or encrypts. */
export function weakSecret(value: string): boolean {
  return value.length < 64 || placeholder(value);
}

/** A value of another length is refused at once, which reveals only its length. */
export function sameInConstantTime(
  given: string | Uint8Array,
  expected: string | Uint8Array,
): boolean {
  const a = typeof given === "string" ? Buffer.from(given) : given;
  const b = typeof expected === "string" ? Buffer.from(expected) : expected;
  return a.length === b.length && timingSafeEqual(a, b);
}
