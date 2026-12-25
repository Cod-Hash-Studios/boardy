/** Written once so the web's guard and the API's check never disagree. */

/** Zod 4's `z.uuid()` pattern, so a passing value never fails Postgres's `uuid` cast. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NIL = "00000000-0000-0000-0000-000000000000";
const MAX = "ffffffff-ffff-ffff-ffff-ffffffffffff";

export function isUuid(value: string): boolean {
  const candidate = value.toLowerCase();
  return candidate === NIL || candidate === MAX || UUID.test(candidate);
}

export function digits(count: number): RegExp {
  return new RegExp(`^\\d{${count}}$`);
}

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** RFC 3986's `pchar` plus `/`, `?` and `#`. */
const PRODUCT_PATH =
  /^\/(?:[A-Za-z0-9._~!$&'()*+,;=:@/-]|%[0-9A-Fa-f]{2})*(?:\?(?:[A-Za-z0-9._~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})*)?(?:#(?:[A-Za-z0-9._~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})*)?$/;
/** A second decoding would turn these into a separator or a control character. */
const DANGEROUS_ESCAPE = /%(?:2f|5c|0[0-9a-f]|1[0-9a-f]|7f|25)/i;

/**
 * A same-origin path, such as a notification's link, that cannot be bent to
 * another host. It must not start with a locale, which each client adds.
 */
export function isProductPath(value: string, locales: readonly string[]): boolean {
  if (!PRODUCT_PATH.test(value) || value.startsWith("//") || DANGEROUS_ESCAPE.test(value))
    return false;
  const path = value.split(/[?#]/, 1)[0] ?? "";
  const segments = path.split("/").slice(1);
  if (segments.some((segment) => segment === "." || segment === "..")) return false;
  return !locales.includes(segments[0] ?? "");
}
