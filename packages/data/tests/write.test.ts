import { describe, expect, it } from "bun:test";
import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";
import { ApiRequestError } from "../src/api-client";
import { madeNow, moduleWriteOptions } from "../src/hooks/write";
import { createIdempotencyKeys } from "../src/idempotency";

/** Run through a `MutationObserver`, without React. */

const LIST = ["rows", { organizationId: "A" }, "list"] as const;
const AUDIT = ["audit"] as const;
const OTHER = ["other"] as const;

function cacheWith(...keys: (readonly unknown[])[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const key of keys) client.setQueryData(key, ["cached"]);
  const invalidated = (key: readonly unknown[]) =>
    client.getQueryState(key)?.isInvalidated ?? false;
  return { client, invalidated };
}

let sequence = 0;
const keys = () => createIdempotencyKeys(() => `key-${++sequence}`);

describe("a write reads again what it declares stale", () => {
  it("on success, every key it names and nothing else", async () => {
    const { client, invalidated } = cacheWith(LIST, AUDIT, OTHER);
    const options = moduleWriteOptions(client, keys(), {
      mutationFn: async (input: string) => input,
      stale: () => [["rows"], AUDIT],
    });
    await new MutationObserver(client, options).mutate(madeNow("a"));
    expect([invalidated(LIST), invalidated(AUDIT), invalidated(OTHER)]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("refused because the row changed since it was read, and only then", async () => {
    for (const [code, expected] of [
      ["REVISION_CHANGED", true],
      ["FORBIDDEN", false],
    ] as const) {
      const { client, invalidated } = cacheWith(LIST);
      const options = moduleWriteOptions(client, keys(), {
        mutationFn: async () => {
          throw new ApiRequestError({ message: "", status: 412, code });
        },
        stale: () => [["rows"]],
      });
      await new MutationObserver(client, options).mutate(madeNow("a")).catch(() => undefined);
      expect(invalidated(LIST)).toBe(expected);
    }
  });

  it("refused half done, a write of several rows: on any refusal", async () => {
    const { client, invalidated } = cacheWith(LIST);
    const options = moduleWriteOptions(client, keys(), {
      mutationFn: async () => {
        throw new ApiRequestError({ message: "", status: 403, code: "FORBIDDEN" });
      },
      stale: () => [["rows"]],
      partial: true,
    });
    await new MutationObserver(client, options).mutate(madeNow("a")).catch(() => undefined);
    expect(invalidated(LIST)).toBe(true);
  });

  it("after an optimistic patch, which a refusal puts back", async () => {
    const { client, invalidated } = cacheWith(AUDIT);
    client.setQueryData(LIST, ["a", "b"]);
    const options = moduleWriteOptions<string, void, string[]>(client, keys(), {
      mutationFn: async () => {
        expect(client.getQueryData(LIST)).toEqual(["b"]);
        throw new ApiRequestError({ message: "", status: 403, code: "FORBIDDEN" });
      },
      stale: () => [["rows"], AUDIT],
      optimistic: { queryKey: LIST, apply: (rows, id) => rows?.filter((row) => row !== id) },
    });
    await new MutationObserver(client, options).mutate(madeNow("a")).catch(() => undefined);
    expect(client.getQueryData(LIST)).toEqual(["a", "b"]);
    expect(invalidated(AUDIT)).toBe(true);
  });
});

describe("a write's refusal for a changed row arrives with the row as it now is", () => {
  it("the 412's reads land before the refusal reaches the caller", async () => {
    // `useRowForm` compares against the cached row when the refusal arrives, so a later read would compare with the old version.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ROW = ["rows", { organizationId: "A" }, "detail", "r1"] as const;
    let revision = 3;
    client.setQueryData(ROW, { revision });
    // An active query, so an invalidation reads it again.
    const unsubscribe = new QueryObserver(client, {
      queryKey: ROW,
      // Slower than the refusal's path to the caller.
      queryFn: async () => {
        for (let turn = 0; turn < 50; turn++) await Promise.resolve();
        return { revision };
      },
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => {});
    const options = moduleWriteOptions(client, keys(), {
      mutationFn: async () => {
        revision = 4;
        throw new ApiRequestError({ message: "", status: 412, code: "REVISION_CHANGED" });
      },
      stale: () => [["rows"]],
    });
    const seen = await new MutationObserver(client, options).mutate(madeNow("a")).then(
      () => "saved",
      () => (client.getQueryData(ROW) as { revision: number }).revision,
    );
    unsubscribe();
    expect(seen).toBe(4);
  });
});

describe("a write's action keeps its key until the API confirms it", () => {
  it("sends the same key again after a lost answer, and a new one after a success", async () => {
    const client = new QueryClient();
    const sent: string[] = [];
    let lose = true;
    const options = moduleWriteOptions(client, keys(), {
      mutationFn: async (_input: { title: string }, { key }) => {
        sent.push(key());
        if (lose) throw new ApiRequestError({ message: "", code: "NETWORK_ERROR" });
      },
      stale: () => [],
    });
    const write = () => new MutationObserver(client, options).mutate(madeNow({ title: "a" }));
    await write().catch(() => undefined);
    lose = false;
    await write();
    await write();
    expect(sent[0]).toBe(sent[1] as string);
    expect(sent[2]).not.toBe(sent[1] as string);
  });
});
