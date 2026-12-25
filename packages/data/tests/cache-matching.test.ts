import { describe, expect, it } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { rollback } from "../src/hooks/optimistic";
import { auditKeys } from "../src/modules/audit/keys";

/** Asserts the trade-off `keys.ts` describes. No key has a second dimension yet, so `widerKey` stands in for one. */
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

const widerKey = [...auditKeys.all, { organizationId: A, teamId: "t1" }, "list", {}];

function seeded(): QueryClient {
  const client = new QueryClient();
  client.setQueryData(auditKeys.list(A), "A");
  client.setQueryData(auditKeys.list(B), "B");
  client.setQueryData(widerKey, "A/t1");
  return client;
}

describe("what an object scope segment matches", () => {
  it("reaches a key that grew a second dimension — the benefit", () => {
    const client = seeded();
    const reached = client.getQueryCache().findAll({ queryKey: auditKeys.scope(A) });
    expect(reached).toHaveLength(2);
  });

  it("still isolates the other organization — the property that matters most", () => {
    const client = seeded();
    const reached = client.getQueryCache().findAll({ queryKey: auditKeys.scope(B) });
    expect(reached).toHaveLength(1);
    expect(reached[0]?.state.data).toBe("B");
  });

  it("over-matches a narrow key against a wider one — the cost", () => {
    // Not a prefix: it matches because its object segment is a subset of the wider one.
    const client = seeded();
    const reached = client.getQueryCache().findAll({ queryKey: auditKeys.list(A) });
    expect(reached).toHaveLength(2);
  });

  it("removeQueries without exact takes the wider key with it", () => {
    // The library's mechanism; the next test asserts this repository's code.
    const loose = seeded();
    loose.removeQueries({ queryKey: auditKeys.list(A) });
    expect(loose.getQueryData(widerKey)).toBeUndefined();
  });

  it("the rollback drops only the entry it patched", () => {
    // Unlike the test above, this fails if `optimistic.ts` drops `exact: true`.
    const client = seeded();
    rollback(client, { previous: undefined, queryKey: auditKeys.list(A) });
    expect(client.getQueryData(auditKeys.list(A))).toBeUndefined();
    expect(client.getQueryData<string>(widerKey)).toBe("A/t1");
    expect(client.getQueryData<string>(auditKeys.list(B))).toBe("B");
  });

  it("the rollback restores what was there when something was", () => {
    // The control: a rollback that always removed would pass the test above.
    const client = seeded();
    rollback(client, { previous: "before", queryKey: auditKeys.list(A) });
    expect(client.getQueryData<string>(auditKeys.list(A))).toBe("before");
  });
});
