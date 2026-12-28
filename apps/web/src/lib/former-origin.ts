import { isMacApp } from "./mac-app";

/**
 * Where a page asked on an origin the app had before is now, or `null` when it is answered as it is:
 * on the app's own origin, on a host never named, and for the Mac app, whose window opens no other
 * origin than the one it was built with until its next version. `/api` is no page: a connector and an
 * installed app go on there (`FORMER_APP_ORIGINS`).
 */
export function movedTo(
  { url, headers, method }: Pick<Request, "url" | "headers" | "method">,
  { appUrl, former }: { appUrl: string; former: readonly string[] },
): string | null {
  if (method !== "GET" && method !== "HEAD") return null;
  const host = headers.get("host");
  if (!former.some((origin) => new URL(origin).host === host) || isMacApp(headers)) return null;
  const { pathname, search } = new URL(url);
  return new URL(appUrl).origin + pathname + search;
}
