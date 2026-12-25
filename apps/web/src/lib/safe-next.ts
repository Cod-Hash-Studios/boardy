/**
 * A `?next=` target passes only as a same-origin path. The URL parser decides, as the browser does:
 * it strips tab, CR and LF, so `/<tab>/evil.com` passes a prefix test yet leads to evil.com.
 * The parsed value is returned and checked again: `/.//evil.example` resolves to `//evil.example`.
 */
const OPAQUE_BASE = "https://next.invalid";

/** Next.js hands a repeated `?next=` to a page as an array. The first value wins. */
export function safeNextPath(value: string | readonly string[] | null | undefined): string | null {
  if (Array.isArray(value)) return safeNextPath(value[0]);
  if (typeof value !== "string" || !value) return null;
  if (!value.startsWith("/")) return null;
  let url: URL;
  try {
    url = new URL(value, OPAQUE_BASE);
  } catch {
    return null;
  }
  if (url.origin !== OPAQUE_BASE) return null;
  const resolved = `${url.pathname}${url.search}${url.hash}`;
  if (!resolved.startsWith("/") || resolved.startsWith("//")) return null;
  return new URL(resolved, OPAQUE_BASE).origin === OPAQUE_BASE ? resolved : null;
}
