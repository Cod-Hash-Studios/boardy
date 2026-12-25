import { setApiClient } from "@app/data/api-client";
import { BROWSER_TIMEOUT_MS, createApiClient } from "@app/data/transport";

/**
 * The browser's `@app/data` client. Requests stay same-origin through the `/api/*` proxy, so cookies need no CORS.
 * Organization requests name the organization the page shows, and the API acts in it whichever the
 * session holds, so two tabs show two of them (decision 0039).
 */

type UnauthorizedHandler = () => void | Promise<void>;

/**
 * An act that expects its own 401s, such as the sign-out, suspends the handler with its own token.
 * It never puts back a handler it read, which may have been replaced since.
 * A suspension belongs to its registration, so a new registration starts unsuspended.
 */
type Registration = { handler: UnauthorizedHandler; suspended: Set<symbol> };
let registration: Registration | null = null;
let lastRun: Promise<void> = Promise.resolve();
let shownOrganizationId: string | null = null;
/** The organization the person is leaving, or deleting, from this tab. */
let leavingOrganizationId: string | null = null;

/** For `ProtectedZone` alone. The returned function never unregisters a handler registered since. */
export function registerUnauthorizedHandler(handler: UnauthorizedHandler): () => void {
  const mine: Registration = { handler, suspended: new Set() };
  registration = mine;
  return () => {
    if (registration === mine) registration = null;
  };
}

/** Returns the resume function. Resuming twice, or after a new registration, does nothing. */
export function suspendUnauthorized(): () => void {
  const held = registration;
  if (!held) return () => {};
  const token = Symbol("suspended");
  held.suspended.add(token);
  return () => void held.suspended.delete(token);
}

/** The Better Auth client, which bypasses this client, reports its 401s here too. */
export function notifyUnauthorized(): void {
  const current = registration;
  if (!current || current.suspended.size > 0) return;
  lastRun = Promise.resolve(current.handler());
}

/** A test awaits this before asserting that a 401 sent nobody away. */
export function unauthorizedHandled(): Promise<void> {
  return lastRun;
}

/**
 * Called before this tab leaves or deletes an organization: a request of its own still under way
 * there, a read or the live stream reconnecting, is then refused by the act itself, which says so.
 * The returned function is for an act that failed.
 */
export function expectOrganizationGone(organizationId: string): () => void {
  leavingOrganizationId = organizationId;
  return () => {
    if (leavingOrganizationId === organizationId) leavingOrganizationId = null;
  };
}

export const api = createApiClient({
  url: (path) => path,
  timeoutMs: BROWSER_TIMEOUT_MS,
  init: { credentials: "same-origin" },
  onSessionGone: notifyUnauthorized,
});

/** Sent with every organization request. `null` sends none. */
export function setShownOrganization(organizationId: string | null): void {
  // Shown another, it has left: the same one, joined again, may be lost again.
  if (organizationId && organizationId !== leavingOrganizationId) leavingOrganizationId = null;
  shownOrganizationId = organizationId;
  api.showOrganization(organizationId);
}

/** Hears once that the organization shown is no longer the person's, by no act of this tab. */
export function setOrganizationGoneHandler(handler: (() => void) | null): void {
  // The same once no screen shows any.
  if (!handler) leavingOrganizationId = null;
  api.onOrganizationGone(
    handler &&
      ((organizationId) => {
        if (organizationId !== shownOrganizationId || organizationId === leavingOrganizationId)
          return;
        // However many requests are refused at once, the page leaves it once.
        leavingOrganizationId = organizationId;
        handler();
      }),
  );
}

setApiClient(api);
