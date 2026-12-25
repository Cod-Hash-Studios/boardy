import type { Mutation, MutationCacheNotifyEvent, QueryClient } from "@tanstack/react-query";

/**
 * A write whose screen closed while it was pending is marked unseen, so its outcome is not lost.
 * Sent, it leaves the cache. Refused, it stays until the person resends or drops it, or the session ends.
 */

// biome-ignore lint/suspicious/noExplicitAny: TanStack's own cache holds mutations of any shape.
type AnyMutation = Mutation<any, any, any, any>;

const UNSEEN = "unseen";

export const unseen = (mutation: AnyMutation): boolean => mutation.meta?.[UNSEEN] === true;

/** A marked write is never collected, so a refusal waits for the person rather than five minutes. */
function mark(mutation: AnyMutation, value: boolean): void {
  if (unseen(mutation) === value) return;
  mutation.setOptions({
    ...mutation.options,
    ...(value ? { gcTime: Number.POSITIVE_INFINITY } : {}),
    meta: { ...mutation.options.meta, [UNSEEN]: value },
  });
  // Clears the collection timer the observer's leaving started, which `setOptions()` keeps.
  if (value) mutation.destroy();
}

export function forgetWrite(queryClient: QueryClient, mutation: AnyMutation): void {
  queryClient.getMutationCache().remove(mutation);
  mutation.destroy();
}

/** Call once per client. */
export function followUnseenWrites(queryClient: QueryClient): void {
  queryClient.getMutationCache().subscribe((event: MutationCacheNotifyEvent) => {
    const { mutation } = event;
    if (!mutation) return;
    // Added already pending, it was restored from a phone's store, and no screen shows it.
    if (event.type === "added" && mutation.state.status === "pending") mark(mutation, true);
    else if (event.type === "observerAdded") mark(mutation, false);
    else if (event.type === "observerRemoved") {
      if (mutation.state.status === "pending") mark(mutation, true);
      // Once unmarked and settled under a screen, it is collected like any other.
      else if (!unseen(mutation) && mutation.gcTime === Number.POSITIVE_INFINITY)
        forgetWrite(queryClient, mutation);
    } else if (event.type === "updated" && event.action.type === "success" && unseen(mutation))
      forgetWrite(queryClient, mutation);
  });
}
