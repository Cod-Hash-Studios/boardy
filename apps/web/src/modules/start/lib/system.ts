/** What the visitor's machine is, as far as the app goes. */
export type System = "mac" | "windows" | "linux" | "phone";

/** Read on the server, so the page comes right; an iPad says that it is a Mac (`isTouchMac`). */
export function systemOf(userAgent: string): System {
  if (/Mobi|Android|iPhone|iPad/.test(userAgent)) return "phone";
  if (userAgent.includes("Macintosh")) return "mac";
  return userAgent.includes("Windows") ? "windows" : "linux";
}

export const inTheApp = (userAgent: string) => /\bElectron\//.test(userAgent);
