/**
 * Carries the browser's time zone to the server.
 * It lives outside any `"use client"` module, or a Server Component would import a client reference, not the value.
 */
export const TIME_ZONE_COOKIE = "tz";

/** `Secure` on https only, since the browser refuses it on http and local development would lose the zone. */
export function timeZoneCookie(zone: string, protocol: string): string {
  const secure = protocol === "https:" ? "; Secure" : "";
  return `${TIME_ZONE_COOKIE}=${encodeURIComponent(zone)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}
