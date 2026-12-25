import type { QueryClient } from "@tanstack/react-query";
import { createIdempotencyKeys } from "../idempotency";
import { type ModuleWriteOptions, moduleWriteOptions } from "./write";

/**
 * The writes a phone keeps across a restart while they wait for the network, one line per module.
 * Typed by its entries' interface, never by its members, so it stands empty.
 */
// biome-ignore lint/suspicious/noExplicitAny: each entry is typed by its own service.
export const PERSISTED_WRITES: readonly ModuleWriteOptions<any, any, any>[] = [];

/**
 * A restored mutation has no screen to give it its function, so each kept write's is registered
 * under its key. Call before the store is restored: a mutation reads its defaults when it is rebuilt.
 */
// @public: read by the template's native app, which Boardy removed.
export function registerPersistedWrites(queryClient: QueryClient): void {
  for (const write of PERSISTED_WRITES) {
    if (!write.mutationKey) throw new Error("A kept write needs a mutationKey");
    // The key a restored write sends is its own (`Made.key`), so these keys are never drawn.
    queryClient.setMutationDefaults(
      write.mutationKey,
      moduleWriteOptions(queryClient, createIdempotencyKeys(), write),
    );
  }
}
