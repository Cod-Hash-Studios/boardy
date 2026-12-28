/**
 * What the shell lets a page do (docs/desktop.md), decided on plain values: `hardening.ts` puts
 * each question to Electron's events.
 */

export type Destination = "app" | "system" | "none";

/** What the system's own apps open with no danger: never a scheme that could start a program. */
const SYSTEM_PROTOCOLS = new Set(["https:", "http:", "mailto:"]);

/** Where a link, a redirect or a new window goes: in the app, to the system's browser, nowhere. */
export function destinationOf(address: string, origin: string): Destination {
  if (!URL.canParse(address)) return "none";
  const url = new URL(address);
  // Credentials in an address disguise its host.
  if (url.username || url.password) return "none";
  if (!SYSTEM_PROTOCOLS.has(url.protocol)) return "none";
  return url.origin === origin ? "app" : "system";
}

const FRAME_PROTOCOLS = new Set(["https:", "about:", "data:", "blob:"]);

/**
 * A frame inside a page, a screen's most often, whose sandbox and policy are the web app's: here it
 * is only kept off the machine's files and the shell's own scheme.
 */
export function mayFrameLoad(address: string, origin: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol } = new URL(address);
  return FRAME_PROTOCOLS.has(protocol) || (protocol === "http:" && origin.startsWith("http:"));
}

/**
 * Better Auth's, whatever the product's prefix (`apps/web/src/legal/storages.ts`), on the product's
 * own host: a picture that a screen shows may set the same name on its own.
 */
export const isSessionCookie = (
  { name, domain }: { name: string; domain?: string },
  origin: string,
): boolean => name.endsWith(".session_token") && domain === new URL(origin).hostname;

/** The theme's preset (`apps/web/src/lib/theme-preset.ts`), on the product's own host too. */
export const isPresetCookie = (
  { name, domain }: { name: string; domain?: string },
  origin: string,
): boolean => name === "board-theme" && domain === new URL(origin).hostname;

/** A copy button and a video in full screen. Every other permission is refused, a future one too. */
const PERMISSIONS = new Set(["clipboard-sanitized-write", "fullscreen"]);

export function mayUse(
  permission: string,
  asker: { url: string; isMainFrame: boolean },
  origin: string,
): boolean {
  return (
    PERMISSIONS.has(permission) && asker.isMainFrame && destinationOf(asker.url, origin) === "app"
  );
}

/**
 * Who may ask for the agents of the machine: a page of the product itself, never a frame inside
 * one, a board's screen being such a frame.
 */
export const mayAskAgents = (
  asker: { origin: string; isMainFrame: boolean },
  origin: string,
): boolean => asker.isMainFrame && asker.origin === origin;

/** The names of the switches a program was started with, as Chromium reads them on each system. */
export function switchesOf(argv: readonly string[], platform: NodeJS.Platform): string[] {
  const written = platform === "win32" ? /^(?:--?|\/)([^=]+)/ : /^--?([^=]+)/;
  return argv.flatMap((argument) => {
    const name = written.exec(argument)?.[1];
    if (!name) return [];
    return platform === "win32" ? name.toLowerCase() : name;
  });
}
