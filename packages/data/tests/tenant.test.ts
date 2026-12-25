import { describe, expect, it } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { keepPreviousDataWithin, markOrganizationStale, organizationOf } from "../src/hooks/tenant";
import { auditKeys } from "../src/modules/audit/keys";
import { organizationsKeys } from "../src/modules/organizations/keys";
import { usersKeys } from "../src/modules/users/keys";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("organizationOf", () => {
  it("reads the organization of a tenant-scoped key, and none from another", () => {
    expect(organizationOf(auditKeys.list(A))).toBe(A);
    expect(organizationOf(organizationsKeys.active(B))).toBe(B);
    expect(organizationOf(usersKeys.profile())).toBeNull();
    expect(organizationOf(organizationsKeys.list())).toBeNull();
  });
});

describe("keepPreviousDataWithin", () => {
  const rows = { entries: ["A's entry"] };

  it("keeps the previous page on screen within the organization", () => {
    const placeholder = keepPreviousDataWithin(A);
    expect(placeholder(rows, { queryKey: auditKeys.list(A, { page: 1 }) })).toBe(rows);
  });

  it("never shows the previous organization's rows for the next one", () => {
    const placeholder = keepPreviousDataWithin(B);
    expect(placeholder(rows, { queryKey: auditKeys.list(A, { page: 1 }) })).toBeUndefined();
  });
});

describe("markOrganizationStale", () => {
  it("marks what the previous organization cached as stale, and fetches nothing", async () => {
    const client = new QueryClient();
    let fetched = 0;
    const count = async () => {
      fetched++;
      return "fetched";
    };
    // Observed, so a plain invalidation would refetch, though the session no longer acts in A.
    for (const key of [auditKeys.list(A), auditKeys.list(B), usersKeys.profile()]) {
      client.setQueryData(key, "cached");
      new QueryObserver(client, { queryKey: key, queryFn: count, staleTime: Infinity }).subscribe(
        () => {},
      );
    }

    // Nothing awaited: a refetch would call the query function before this returns.
    markOrganizationStale(client, A);

    const state = (key: readonly unknown[]) =>
      client.getQueryCache().find({ queryKey: key })?.state;
    expect(state(auditKeys.list(A))?.isInvalidated).toBe(true);
    expect(state(auditKeys.list(B))?.isInvalidated).toBe(false);
    expect(state(usersKeys.profile())?.isInvalidated).toBe(false);
    expect(client.getQueryData<string>(auditKeys.list(A))).toBe("cached");
    expect(fetched).toBe(0);
  });
});
