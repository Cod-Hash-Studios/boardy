"use client";

import {
  type MutateOptions,
  type Mutation,
  mutationOptions,
  type QueryClient,
  type QueryKey,
  type UseMutationOptions,
  type UseMutationResult,
  useMutation,
  useMutationState,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useContext, useMemo, useRef } from "react";
import { ApiRequestError, shownOrganization } from "../api-client";
import { createIdempotencyKeys, type IdempotencyKeys } from "../idempotency";
import { forgetWrite, unseen } from "../unseen-writes";
import { type OptimisticContext, optimisticListOptions } from "./optimistic";
import { ShownOrganization } from "./shown-organization";

/**
 * A write's input with the organization shown at `mutate()`.
 * It lives in the mutation's variables because a render replaces the options while the write is pending.
 */
export interface Made<TInput> {
  input: TInput;
  organization: string | null;
  /** A kept write's idempotency key, drawn at `mutate()`, so the write resumed after a restart sends it. */
  key?: string;
}

export const madeNow = <TInput>(
  input: TInput,
  organization = shownOrganization(),
): Made<TInput> => ({ input, organization });

export interface WriteScope {
  /** The same key while the same input is resent before the API confirms it, a new one after. */
  key: () => string;
  /** The organization shown when the write was made, so a write resumed after a switch lands where it was made. */
  organization: string | null;
}

export interface ModuleWriteOptions<TInput, TResult, TData> {
  mutationFn: (input: TInput, write: WriteScope) => Promise<TResult>;
  /** Read again on success and on a 412, and the mutation stays pending until those reads land. */
  stale: (input: TInput) => readonly QueryKey[];
  /** Starts with the module root, so `useWaitingWrites()` and `useUnsentWrites()` find every write of the module. */
  mutationKey?: QueryKey;
  /**
   * Kept across a restart on a phone while it waits for the network (`./persisted-writes.ts`):
   * a creation alone, whose idempotency key makes the late send safe. Needs `mutationKey`.
   */
  persist?: boolean;
  /** An answer shown once, a secret: dropped from the mutation cache as soon as no screen holds it. */
  secret?: boolean;
  /** Fails at once offline rather than wait for the network: a write its caller keeps, says and sends again. */
  failsOffline?: boolean;
  /** A multi-row write a refusal can stop half done, so any failure reads the rows again, not only a 412. */
  partial?: boolean;
  /** `queryKey` must be exactly the key the list's hook reads. */
  optimistic?: {
    queryKey: QueryKey;
    apply: (previous: TData | undefined, input: TInput) => TData | undefined;
  };
}

const PERSIST = "persist";

/** Whether a mutation is a kept write's: its `meta`, unlike its options, survives the store. */
// @public: read by the template's native app, which Boardy removed.
// biome-ignore lint/suspicious/noExplicitAny: TanStack's own cache holds mutations of any shape.
export const persisted = (mutation: Mutation<any, any, any, any>): boolean =>
  mutation.meta?.[PERSIST] === true;

function changedElsewhere(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "REVISION_CHANGED";
}

/** Kept apart from React so a test can run them through a `MutationObserver`. */
export function moduleWriteOptions<TInput, TResult, TData = unknown>(
  queryClient: QueryClient,
  keys: IdempotencyKeys,
  options: ModuleWriteOptions<TInput, TResult, TData>,
): UseMutationOptions<TResult, Error, Made<TInput>, OptimisticContext<TData> | undefined> {
  const send = async ({ input, organization, key }: Made<TInput>) => {
    let keyed = false;
    const result = await options.mutationFn(input, {
      key: () => {
        keyed = true;
        return key ?? keys.keyFor(input);
      },
      organization,
    });
    if (keyed) keys.settle();
    return result;
  };
  const stale = ({ input }: Made<TInput>) => options.stale(input);
  if (options.optimistic) {
    const { queryKey, apply } = options.optimistic;
    return optimisticListOptions<Made<TInput>, TData, TResult>(queryClient, {
      queryKey,
      keyPrefix: options.mutationKey,
      apply: (previous, { input }) => apply(previous, input),
      mutationFn: send,
      // Read again whatever the answer, since a refusal puts the row back.
      invalidateKeys: stale,
    });
  }
  const readAgain = (made: Made<TInput>) =>
    Promise.all(stale(made).map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  return {
    ...mutationOptions<TResult, Error, Made<TInput>, OptimisticContext<TData> | undefined>({
      mutationFn: send,
      // Returned, so the mutation stays pending until the screen shows what it did.
      onSuccess: (_result, made) => readAgain(made),
      onError: (error, made) =>
        options.partial || changedElsewhere(error) ? readAgain(made) : undefined,
    }),
    mutationKey: options.mutationKey,
    ...(options.persist ? { meta: { [PERSIST]: true } } : {}),
    ...(options.secret ? { gcTime: 0 } : {}),
    ...(options.failsOffline ? { networkMode: "always" } : {}),
  };
}

export interface UnseenWriteRow<TInput> {
  id: number;
  mutationKey: QueryKey;
  input: TInput;
  organization: string | null;
}

/** Pending writes no screen shows, paused offline or under way, so a slow answer does not invite a second try. */
export function useWaitingWrites<TInput>(mutationKey: QueryKey): UnseenWriteRow<TInput>[] {
  return useMutationState({
    filters: { mutationKey, status: "pending", predicate: unseen },
    select: rowOf<TInput>,
  });
}

function rowOf<TInput>(mutation: {
  mutationId: number;
  options: { mutationKey?: QueryKey };
  state: { variables: unknown };
}): UnseenWriteRow<TInput> {
  const made = mutation.state.variables as Made<TInput>;
  return {
    id: mutation.mutationId,
    mutationKey: mutation.options.mutationKey ?? [],
    input: made.input,
    organization: made.organization,
  };
}

/** Failed writes no screen showed. `send()` resends one with its first idempotency key and organization. */
export function useUnsentWrites<TInput>(mutationKey: QueryKey): {
  writes: UnseenWriteRow<TInput>[];
  send: (id: number) => void;
  drop: (id: number) => void;
} {
  const queryClient = useQueryClient();
  const writes = useMutationState({
    filters: { mutationKey, status: "error", predicate: unseen },
    select: rowOf<TInput>,
  });
  const find = useCallback(
    (id: number) =>
      queryClient.getMutationCache().find({ predicate: (m) => m.mutationId === id && unseen(m) }),
    [queryClient],
  );
  return {
    writes,
    send: useCallback(
      (id: number) => {
        const mutation = find(id);
        // Refused again, it is listed again.
        mutation?.execute(mutation.state.variables).catch(() => undefined);
      },
      [find],
    ),
    drop: useCallback(
      (id: number) => {
        const mutation = find(id);
        if (mutation) forgetWrite(queryClient, mutation);
      },
      [find, queryClient],
    ),
  };
}

/** The one write hook. The organization rides beside the input, out of the caller's sight. */
export function useModuleWrite<TInput, TResult, TData = unknown>(
  options: ModuleWriteOptions<TInput, TResult, TData>,
): UseMutationResult<TResult, Error, TInput, OptimisticContext<TData> | undefined> {
  type Context = OptimisticContext<TData> | undefined;
  const queryClient = useQueryClient();
  // Kept across renders so a resend after a lost answer reuses the first key.
  const keys = useRef<IdempotencyKeys | null>(null);
  keys.current ??= createIdempotencyKeys();
  const result = useMutation(moduleWriteOptions(queryClient, keys.current, options));
  const { mutate, mutateAsync } = result;
  const { persist } = options;
  // The surface's own, not the client's: a write its unmount makes comes once the tab shows another.
  const drawnIn = useContext(ShownOrganization);
  const made = useCallback(
    (input: TInput): Made<TInput> => {
      const now = madeNow(input, drawnIn);
      return persist ? { ...now, key: keys.current?.keyFor(input) } : now;
    },
    [persist, drawnIn],
  );
  const forCaller = useCallback(
    (given?: MutateOptions<TResult, Error, TInput, Context>) =>
      given &&
      ({
        onSuccess:
          given.onSuccess &&
          ((data, made, context, fn) => given.onSuccess?.(data, made.input, context, fn)),
        onError:
          given.onError &&
          ((error, made, context, fn) => given.onError?.(error, made.input, context, fn)),
        onSettled:
          given.onSettled &&
          ((data, error, made, context, fn) =>
            given.onSettled?.(data, error, made.input, context, fn)),
      } satisfies MutateOptions<TResult, Error, Made<TInput>, Context>),
    [],
  );
  const caller = useMemo(
    () => ({
      mutate: (input: TInput, given?: MutateOptions<TResult, Error, TInput, Context>) =>
        mutate(made(input), forCaller(given)),
      mutateAsync: (input: TInput, given?: MutateOptions<TResult, Error, TInput, Context>) =>
        mutateAsync(made(input), forCaller(given)),
    }),
    [mutate, mutateAsync, forCaller, made],
  );
  return {
    ...result,
    ...caller,
    variables: result.variables?.input,
  } as UseMutationResult<TResult, Error, TInput, Context>;
}
