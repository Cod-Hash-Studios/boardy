import { describe, expect, it } from "bun:test";
import { HOUR, MINUTE, SECOND } from "@app/utils/time";
import { queryOptions } from "@tanstack/react-query";
import {
  PERSISTED_PAGES,
  type PersistScope,
  shouldPersistQuery,
  TTL,
  trimForStorage,
} from "../src/cache";
import { meQuery } from "../src/modules/users/queries";
import { createQueryClient } from "../src/query-client";

describe("TTL", () => {
  it("holds data others change 30 s, the caller's own 5 min, a catalogue 1 h, a live read 0", () => {
    expect(TTL).toEqual({ SHARED: 30 * SECOND, PRIVATE: 5 * MINUTE, REF: HOUR, LIVE: 0 });
  });

  it("is what a query is held to when its builder names none", () => {
    expect(createQueryClient().getDefaultOptions().queries?.staleTime).toBe(TTL.PRIVATE);
  });
});

describe("the persisted cache", () => {
  const A = "6b8f1d2e-0c4a-4b7e-9f3d-1a2b3c4d5e6f";
  const B = "7c9a2e3f-1d5b-4c8f-8a4e-2b3c4d5e6f70";

  async function cached(
    key: readonly unknown[],
    meta: { persist?: PersistScope } | undefined,
    fails = false,
  ) {
    const client = createQueryClient();
    await client
      .fetchQuery({
        queryKey: key,
        queryFn: async () => {
          if (fails) throw new Error("refused");
          return ["row"];
        },
        retry: false,
        ...(meta ? { meta } : {}),
      })
      .catch(() => undefined);
    const query = client.getQueryCache().find({ queryKey: key, exact: true });
    if (!query) throw new Error("no query");
    client.clear();
    return query;
  }

  it("keeps a success its builder marked, for the account or the active organization", async () => {
    expect(shouldPersistQuery(await cached(["users", "profile"], { persist: "account" }), A)).toBe(
      true,
    );
    expect(
      shouldPersistQuery(
        await cached(["rows", { organizationId: A }, "list"], { persist: "organization" }),
        A,
      ),
    ).toBe(true);
  });

  it("keeps no unmarked query, no failed one, and no other organization's rows", async () => {
    expect(shouldPersistQuery(await cached(["rows", { organizationId: A }], undefined), A)).toBe(
      false,
    );
    expect(
      shouldPersistQuery(await cached(["users", "profile"], { persist: "account" }, true), A),
    ).toBe(false);
    const other = await cached(["rows", { organizationId: B }, "list"], {
      persist: "organization",
    });
    expect(shouldPersistQuery(other, A)).toBe(false);
    expect(shouldPersistQuery(other, null)).toBe(false);
  });

  it("marks nothing but the account or the organization", () => {
    const options = queryOptions({
      queryKey: ["rows"],
      queryFn: async () => [],
      // @ts-expect-error: a scope the cache does not know is refused by the type.
      meta: { persist: "yes" },
    });
    expect(options.meta as unknown).toEqual({ persist: "yes" });
  });

  it("keeps the first pages of a list and their cursors", () => {
    const pages = Array.from({ length: PERSISTED_PAGES + 2 }, (_, index) => ({ index }));
    const pageParams = pages.map((_, index) => (index === 0 ? undefined : `c${index}`));
    const trimmed = trimForStorage({ pages, pageParams }) as {
      pages: unknown[];
      pageParams: unknown[];
    };
    expect(trimmed.pages).toEqual(pages.slice(0, PERSISTED_PAGES));
    expect(trimmed.pageParams).toEqual(pageParams.slice(0, PERSISTED_PAGES));
    expect(trimForStorage({ id: "row" })).toEqual({ id: "row" });
  });
});

describe("what a phone keeps of the profile", () => {
  it("keeps the profile as the account's", () => {
    expect(meQuery().meta).toEqual({ persist: "account" });
    expect([...meQuery().queryKey]).toEqual(["users", "profile"]);
  });
});
