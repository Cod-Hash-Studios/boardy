import type { Locale } from "@app/types";
import { env } from "../../config/env";

/**
 * A request from the native app gets a web link that hands the token to the app, which holds the session.
 * The browser opening Better Auth's own link would lack it for someone signed in on the phone only.
 * The link is https, since mail clients may strip a custom scheme, and the token sits in the fragment, which no browser sends.
 */
export function deletionLink(
  betterAuthUrl: string,
  token: string,
  locale: Locale,
  headers?: Headers,
): string {
  const scheme = env.MOBILE_APP_SCHEME;
  if (scheme && headers?.get("origin") === `${scheme}://`)
    return `${new URL(env.BETTER_AUTH_URL).origin}/${locale}/app/delete-account#token=${encodeURIComponent(token)}`;
  return betterAuthUrl;
}
