import { notifyManager, type QueryClient } from "@tanstack/react-query";

/**
 * Empties the client at sign-out or a confirmed 401, so no screen keeps anything of the person who left.
 * Reads are cancelled first, since a query removed mid-fetch schedules a collection nothing clears.
 * `clear()` tells no mounted observer, so each observed query is then `reset()`; `resetQueries()` would refetch them all at once instead.
 */
export async function endSession(
  queryClient: QueryClient,
  forget: () => Promise<void> = async () => undefined,
): Promise<void> {
  await queryClient.cancelQueries();
  const left = queryClient.getQueryCache().getAll();
  // Stops the collection timers `clear()` leaves running on writes it no longer holds.
  for (const mutation of queryClient.getMutationCache().getAll()) mutation.destroy();
  queryClient.clear();
  await forget();
  notifyManager.batch(() => {
    for (const query of left) if (query.getObserversCount() > 0) query.reset();
  });
}
