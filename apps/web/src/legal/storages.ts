/**
 * What the web keeps in a browser, as the cookies page lists it. A `*` in a name stands for what varies.
 * `apps/web/e2e/legal.spec.ts` refuses anything the browser holds that no entry names.
 * A new entry needs its purpose under `legal.cookies.purposes`.
 */

export type StorageKind = "cookie" | "localStorage" | "sessionStorage" | "indexedDB";

export interface BrowserStorage {
  /** The key under `legal.cookies.purposes`. */
  id:
    | "locale"
    | "timeZone"
    | "session"
    | "impersonation"
    | "consent"
    | "theme"
    | "preferences"
    | "analytics"
    | "push"
    | "pictures";
  name: string;
  kinds: readonly [StorageKind, ...StorageKind[]];
  afterConsent: boolean;
}

export const STORAGES: readonly BrowserStorage[] = [
  { id: "locale", name: "NEXT_LOCALE", kinds: ["cookie"], afterConsent: false },
  { id: "timeZone", name: "tz", kinds: ["cookie"], afterConsent: false },
  { id: "session", name: "*.session_token", kinds: ["cookie"], afterConsent: false },
  { id: "consent", name: "consent", kinds: ["cookie"], afterConsent: false },
  { id: "theme", name: "theme", kinds: ["localStorage"], afterConsent: false },
  // The theme's preset, read by the root layout (`lib/theme-preset.ts`).
  { id: "theme", name: "board-theme", kinds: ["cookie"], afterConsent: false },
  { id: "preferences", name: "list-preferences", kinds: ["localStorage"], afterConsent: false },
  { id: "preferences", name: "board-preferences", kinds: ["localStorage"], afterConsent: false },
  { id: "preferences", name: "ai-disclosure", kinds: ["localStorage"], afterConsent: false },
  // Whether the welcome's film is still to be shown, kept by this browser (`stores/welcome.ts`).
  { id: "preferences", name: "welcome", kinds: ["localStorage"], afterConsent: false },
  // Whether this browser opens boards in the desktop app, once signed in from it (`stores/desktop-app.ts`).
  { id: "preferences", name: "desktop-app", kinds: ["localStorage"], afterConsent: false },
  // When this browser last said an organization is full, once a day (`stores/full-organization.ts`).
  { id: "preferences", name: "full-organization", kinds: ["localStorage"], afterConsent: false },
  {
    id: "analytics",
    name: "ph_*",
    kinds: ["cookie", "localStorage", "sessionStorage"],
    afterConsent: true,
  },
  { id: "analytics", name: "__ph_opt_in_out_*", kinds: ["localStorage"], afterConsent: true },
  // Written only once the person turns push on (`lib/push/push.ts`).
  { id: "push", name: "push-device", kinds: ["localStorage"], afterConsent: false },
  { id: "push", name: "firebase-*-database", kinds: ["indexedDB"], afterConsent: false },
  // The screens a board has drawn, kept for its next visit and dropped at sign-out (`lib/kept-pictures.ts`).
  { id: "pictures", name: "boardy-pictures", kinds: ["indexedDB"], afterConsent: false },
  // Their pages and files, kept to lay them in milliseconds, dropped at sign-out (`lib/kept-screens.ts`).
  { id: "pictures", name: "boardy-screens", kinds: ["indexedDB"], afterConsent: false },
];

/** Listed on the page but out of the end-to-end walk's reach, so checked by hand. */
export const UNWALKED_STORAGES: readonly BrowserStorage[] = [
  { id: "session", name: "*.state", kinds: ["cookie"], afterConsent: false },
  // The admin's own session, kept aside during an impersonation.
  { id: "impersonation", name: "*.admin_session", kinds: ["cookie"], afterConsent: false },
];

/** `*` matches any run of characters. Cookie prefixes `__Secure-` and `__Host-` are ignored. */
export function namedBy(pattern: string, name: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
  return new RegExp(`^(?:__Secure-|__Host-)?${escaped}$`).test(name);
}
