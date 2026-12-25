import { env } from "../../config/env";

/** By exact name: a looser test would spend a database read on another app's cookie on the parent domain. */
export function carriesSessionCookie(headers: Headers): boolean {
  return (headers.get("cookie") ?? "").split(";").some(isSessionCookie);
}

/** Takes the session cookie out of a request's headers, in place, leaving its other cookies. */
export function dropSessionCookie(headers: Headers): void {
  const kept = (headers.get("cookie") ?? "").split(";").filter((pair) => !isSessionCookie(pair));
  if (kept.length > 0) headers.set("cookie", kept.join(";"));
  else headers.delete("cookie");
}

function isSessionCookie(pair: string): boolean {
  const separator = pair.indexOf("=");
  return separator > 0 && pair.slice(0, separator).trim() === env.sessionCookieName;
}
