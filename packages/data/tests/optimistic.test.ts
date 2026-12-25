import { describe, expect, it } from "bun:test";
import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";
import { optimisticListOptions } from "../src/hooks/optimistic";

function held() {
  let settle!: () => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<void>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return { promise, settle, fail };
}

const KEY = ["rows", { organizationId: "A" }] as const;

/** Records the cache on every change, so a row that comes back for a moment is seen. */
function screen(rows: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const server = new Set(rows);
  client.setQueryData(KEY, [...rows]);
  new QueryObserver(client, {
    queryKey: KEY,
    queryFn: async () => [...server],
    staleTime: Number.POSITIVE_INFINITY,
  }).subscribe(() => {});
  const seen: string[][] = [];
  client.getQueryCache().subscribe(() => {
    const data = client.getQueryData<string[]>(KEY);
    if (data) seen.push(data);
  });
  const answers = new Map<string, ReturnType<typeof held>>();
  /** Settled once both deletes reached their request, each patch applied. */
  const both = held();
  const options = optimisticListOptions<string, string[]>(client, {
    queryKey: KEY,
    mutationFn: async (id) => {
      const answer = held();
      answers.set(id, answer);
      if (answers.size === 2) both.settle();
      await answer.promise;
      server.delete(id);
    },
    apply: (previous, id) => previous?.filter((row) => row !== id),
  });
  const remove = (id: string) =>
    new MutationObserver(client, options).mutate(id).catch(() => undefined);
  return { client, seen, answers, remove, bothSent: both.promise };
}

/** Until no mutation and no fetch is running: the screen has caught up. */
function settled(client: QueryClient): Promise<void> {
  return new Promise((resolve) => {
    const check = () =>
      client.isMutating() === 0 && client.isFetching() === 0 ? resolve() : setTimeout(check, 0);
    check();
  });
}

describe("concurrent optimistic deletes of one list", () => {
  it("never shows a row whose delete is in flight when another delete settles", async () => {
    const { client, seen, answers, remove, bothSent } = screen(["a", "b", "c"]);
    const first = remove("a");
    const second = remove("b");
    await bothSent;
    const before = seen.length;

    answers.get("a")?.settle();
    await first;
    answers.get("b")?.settle();
    await second;
    await settled(client);

    // The trap: the first delete's refetch answers before the server removed "b".
    expect(seen.slice(before).filter((rows) => rows.includes("b"))).toEqual([]);
    expect(client.getQueryData<string[]>(KEY)).toEqual(["c"]);
  });

  it("brings a refused row back without undoing a delete still in flight", async () => {
    const { client, seen, answers, remove, bothSent } = screen(["a", "b", "c"]);
    const first = remove("a");
    const second = remove("b");
    await bothSent;
    const before = seen.length;

    answers.get("a")?.fail(new Error("refused"));
    await first;
    answers.get("b")?.settle();
    await second;
    await settled(client);

    // The trap: the refused delete's snapshot was taken before "b" went.
    expect(seen.slice(before).filter((rows) => rows.includes("b"))).toEqual([]);
    expect(client.getQueryData<string[]>(KEY)).toEqual(["a", "c"]);
  });
});
