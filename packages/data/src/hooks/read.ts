"use client";

import {
  type DefaultError,
  type InfiniteData,
  type QueryKey,
  type UseInfiniteQueryOptions,
  type UseInfiniteQueryResult,
  type UseQueryOptions,
  type UseQueryResult,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";

/** Declared, never exported, so no value can carry it. */
declare const STATES: unique symbol;

/**
 * TanStack's result typed with only `Keep`, the full type hidden under a key only `statesOf()` reads.
 * The key is required, so a plain cast does not compile and only `held()` makes one.
 */
type Held<R, Keep extends keyof R> = Pick<R, Keep> & { readonly [STATES]: R };

/** The brand's one double assertion. */
function held<R, Keep extends keyof R>(result: R): Held<R, Keep> {
  return result as unknown as Held<R, Keep>;
}

/** No states: only `QueryState` (web) and `Read` (native) show them. */
export type QueryRead<TData> = Held<UseQueryResult<TData>, "data" | "refetch">;

export type PagedRead<TData> = Held<
  UseInfiniteQueryResult<TData>,
  "data" | "refetch" | "hasNextPage" | "fetchNextPage" | "isFetchingNextPage"
>;

/** The import registry keeps `useQuery` to this file. */
export function useRead<TQueryFnData, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(
  options: UseQueryOptions<TQueryFnData, DefaultError, TData, TQueryKey>,
): QueryRead<TData> {
  return held(useQuery(options));
}

export function usePagedRead<
  TQueryFnData,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
>(
  options: UseInfiniteQueryOptions<TQueryFnData, DefaultError, TData, TQueryKey, TPageParam>,
): PagedRead<TData> {
  return held(useInfiniteQuery(options));
}

/** Only the files the import registry allows may call this. */
export function statesOf<R extends object>(read: Held<R, never>): R {
  return read as R;
}
