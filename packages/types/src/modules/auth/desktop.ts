import { z } from "zod";
import { DESKTOP_SCHEME } from "./desktop-links";

/**
 * The desktop app's sign-in, by the system's browser (RFC 8252, `docs/desktop.md`): the
 * app opens `DESKTOP_AUTHORIZE_PAGE` with a PKCE challenge and a state of its own, the person
 * agrees there, and the browser hands the app a one-time code through the app's own scheme.
 */

/** The web app's page that asks the person: one address in every language. */
export const DESKTOP_AUTHORIZE_PAGE = "/desktop/authorize";

/** 32 bytes in base64url: the code, the state, the verifier, and a verifier's SHA-256. */
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const desktopRequestSchema = z.strictObject({ codeChallenge: secret, state: secret });
export type DesktopRequest = z.infer<typeof desktopRequestSchema>;

export const desktopExchangeSchema = z.strictObject({ code: secret, codeVerifier: secret });
export type DesktopExchange = z.infer<typeof desktopExchangeSchema>;

const returnSchema = z.strictObject({ code: secret, state: secret });

/** The one address a code is ever sent to. */
export function desktopReturnAddress(code: string, state: string): string {
  return `${DESKTOP_SCHEME}://signed-in?${new URLSearchParams({ code, state })}`;
}

/** What a deep link carries; `null` for any address but `desktopReturnAddress()`'s own. */
export function readDesktopReturn(address: string): z.infer<typeof returnSchema> | null {
  if (!URL.canParse(address)) return null;
  const parsed = returnSchema.safeParse(Object.fromEntries(new URL(address).searchParams));
  if (!parsed.success) return null;
  const { code, state } = parsed.data;
  // Compared whole, so a path, a port, a repeated field or a fragment is refused with the rest.
  return desktopReturnAddress(code, state) === address ? parsed.data : null;
}
