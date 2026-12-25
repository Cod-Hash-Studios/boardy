/** Whether a page is asked by the Mac app, whose window can be of glass (`apps/desktop/src/glass.ts`). */
export const isMacApp = (requestHeaders: Headers) =>
  /Macintosh.*\bElectron\//.test(requestHeaders.get("user-agent") ?? "");
