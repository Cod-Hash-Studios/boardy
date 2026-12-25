import identity from "../../../identity.json" with { type: "json" };

/**
 * The desktop app's own scheme and the link that opens a page of the product in it
 * (`docs/desktop.md`, "Links"). Without zod: every page of a board loads it.
 */

/** A reversed domain name, which no other app claims by accident (RFC 8252, §7.1). */
export const DESKTOP_SCHEME = identity.bundleId;

/** The longest address a tab is kept by. */
const PATH_MAX = 2048;
/** Each character of a path is escaped as three at most. */
const LINK_MAX = PATH_MAX * 3 + 100;
const BASE = "https://product.invalid";

/** A path of the product as a browser writes it, and nothing that resolves to another one. */
function isPath(path: string): boolean {
  if (path.length > PATH_MAX || !URL.canParse(path, BASE)) return false;
  const { origin, pathname, search, hash } = new URL(path, BASE);
  // A host, a `..`, a backslash or a control character is written another way once resolved.
  return origin === BASE && !path.startsWith("//") && pathname + search + hash === path;
}

/** The link that opens a page in the app; `null` for a path that the app would refuse. */
export function desktopOpenAddress(path: string): string | null {
  return isPath(path) ? `${DESKTOP_SCHEME}://open?${new URLSearchParams({ path })}` : null;
}

/** The path a link opens; `null` for any address but `desktopOpenAddress()`'s own. */
export function readDesktopOpen(address: string): string | null {
  if (address.length > LINK_MAX || !URL.canParse(address)) return null;
  const path = new URL(address).searchParams.get("path");
  // Compared whole, so another host, a port, a second field or a fragment is refused with the rest.
  return path !== null && desktopOpenAddress(path) === address ? path : null;
}
