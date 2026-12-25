import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The invitations a new invitation replaced, scoped to one request. If the new email is refused,
 * `./config.ts` restores them, so the address never loses the invitation it held.
 */
const replaced = new AsyncLocalStorage<Set<string>>();

export function withReplacedInvitations<T>(run: () => T): T {
  return replaced.run(new Set(), run);
}

export function noteReplacedInvitations(ids: readonly string[]): void {
  const scope = replaced.getStore();
  for (const id of ids) scope?.add(id);
}

export function replacedInvitations(): string[] {
  return [...(replaced.getStore() ?? [])];
}
