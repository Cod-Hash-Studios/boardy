import { SECOND } from "@app/utils/time";
import { app } from "electron";
import { ORIGIN } from "./config";
import { isSessionCookie } from "./guards";
import { documentsSession } from "./hardening";
import { sessionCookie } from "./product";

/**
 * What the disk keeps of the screens a person has seen (docs/desktop.md): the stores the web app
 * fills and bounds, and what Chromium keeps of the files a page reads, bounded here.
 */
const FILES_READ_BYTES = 256 * 1024 ** 2;

/** Before `ready`: Chromium reads it as it starts. */
export function boundCache(): void {
  app.commandLine.appendSwitch("disk-cache-size", String(FILES_READ_BYTES));
}

let emptied: Promise<void> = Promise.resolve();
let forgetAgents: () => Promise<void> = async () => {};

/** What else ends with a session: the agents' links, keys and conversations. */
export function alsoForget(forget: () => Promise<void>): void {
  forgetAgents = forget;
}

/** Nothing seen outlives its session. The preferences stay, as the web app leaves them. */
export function emptyCache(): Promise<void> {
  const cleared = documentsSession()
    .clearData({ dataTypes: ["cache", "fileSystems", "indexedDB", "serviceWorkers"] })
    // Tried again by the next look for news, each minute while no one is signed in.
    .catch(() => {});
  emptied = Promise.all([cleared, forgetAgents()]).then(() => {});
  return emptied;
}

/** As the app starts and as it quits: what a page read once signed out goes too. */
export async function settleCache(): Promise<void> {
  if (!(await sessionCookie())) await emptyCache();
  await emptied;
}

/** At a sign-out, whichever page asked for it: the web app leaves for one that asks for no session. */
export function emptyAtSignOut(): void {
  documentsSession().cookies.on("changed", (_event, cookie, cause, removed) => {
    // A session renewed removes the cookie it replaces.
    if (removed && cause !== "overwrite" && isSessionCookie(cookie, ORIGIN)) void emptyCache();
  });
}

/** Long enough for an answer: a sign-out never waits for more. */
const LAST_WORDS = 3 * SECOND;

/** Holds a page's sign-out while `withdraw` uses the session it ends. */
export function beforeSignOut(withdraw: () => Promise<void>): void {
  documentsSession().webRequest.onBeforeRequest(
    { urls: [`${ORIGIN}/api/auth/sign-out`] },
    (_request, go) => {
      const late = new Promise<void>((resolve) => setTimeout(resolve, LAST_WORDS));
      void Promise.race([withdraw().catch(() => {}), late]).then(() => go({}));
    },
  );
}
