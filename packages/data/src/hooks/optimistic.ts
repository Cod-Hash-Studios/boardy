"use client";

import { mutationOptions, type QueryClient } from "@tanstack/react-query";

/**
 * Keep `exact: true`: TanStack matches the organization segment partially, so without it a wider key would be deleted too.
 * Over-matching is harmless when invalidating but destroys data here.
 */
export function rollback<TData>(
  queryClient: QueryClient,
  context: { previous?: TData; queryKey?: readonly unknown[] } | undefined,
): void {
  if (!context?.queryKey) return;
  if (context.previous === undefined) {
    // Nothing was cached before, and `setQueryData(undefined)` is a no-op in v5.
    queryClient.removeQueries({ queryKey: context.queryKey, exact: true });
    return;
  }
  queryClient.setQueryData(context.queryKey, context.previous);
}

export type OptimisticContext<TData> = { previous?: TData; queryKey?: readonly unknown[] };

type OptimisticListOptions<TVars, TData, TResult> = {
  /** One key per hook, not per call: it also keys the mutation, so a settling call sees others patching the same list. */
  queryKey: readonly unknown[];
  /** Put before the list's key so `useUnsentWrites(<module>.all)` finds the write. */
  keyPrefix?: readonly unknown[];
  /** Defaults to the patched key. */
  invalidateKeys?: (vars: TVars) => readonly (readonly unknown[])[];
  mutationFn: (vars: TVars) => Promise<TResult>;
  apply: (previous: TData | undefined, vars: TVars) => TData | undefined;
};

/**
 * Only the last concurrent call to settle rolls back or invalidates.
 * An earlier one would refetch before the server applied the later write, or restore a snapshot taken before its patch.
 */
export function optimisticListOptions<TVars, TData, TResult = unknown>(
  queryClient: QueryClient,
  opts: OptimisticListOptions<TVars, TData, TResult>,
) {
  const { queryKey } = opts;
  const mutationKey = [...(opts.keyPrefix ?? ["optimistic"]), ...queryKey];
  const alone = () => queryClient.isMutating({ mutationKey, exact: true }) === 1;

  return mutationOptions<TResult, Error, TVars, OptimisticContext<TData> | undefined>({
    mutationKey,
    mutationFn: opts.mutationFn,

    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey });

      const previous = queryClient.getQueryData<TData>(queryKey);
      queryClient.setQueryData<TData>(queryKey, (old) => opts.apply(old, vars));

      return { previous, queryKey };
    },

    onError: (_err, _vars, context) => {
      if (alone()) rollback(queryClient, context);
    },

    // Returned so the mutation stays pending until the refetch lands.
    onSettled: (_result, _error, vars) => {
      if (!alone()) return;
      const keys = opts.invalidateKeys?.(vars) ?? [queryKey];
      return Promise.all(keys.map((key) => queryClient.invalidateQueries({ queryKey: key })));
    },
  });
}
