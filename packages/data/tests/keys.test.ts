import { describe, expect, it } from "bun:test";
import { filesIn } from "@app/testing/files";
import { type Equal, expectType } from "@app/testing/types";
import { staleBySubject } from "../src/hooks/assemble";
import type { FeatureKeys } from "../src/hooks/feature-keys";
import { REALTIME_STALE } from "../src/hooks/keys";
import { auditKeys } from "../src/modules/audit/keys";
import { auditListInput } from "../src/modules/audit/queries";
import { boardKeys } from "../src/modules/boards/keys";
import { commentsKeys } from "../src/modules/comments/keys";
import { designKeys } from "../src/modules/design/keys";
import { projectKeys } from "../src/modules/projects/keys";
import { proposalsKeys } from "../src/modules/proposals/keys";
import { screenKeys } from "../src/modules/screens/keys";

/** The failure is silent: after a switch, an identical key serves the previous organization's rows from cache. */
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("tenant-scoped query keys", () => {
  it("gives two organizations two different list keys", () => {
    const filters = { page: 1, pageSize: 10 };
    expect(auditKeys.list(A, filters)).not.toEqual(auditKeys.list(B, filters));
  });

  it("gives the same organization the same key, or nothing is cached at all", () => {
    // The control: a per-render key would pass the test above and cache nothing.
    expect(auditKeys.list(A, { page: 1 })).toEqual(auditKeys.list(A, { page: 1 }));
  });

  it("lets one organization be invalidated when a second scope dimension is added", () => {
    const scope = auditKeys.scope(A);
    const wider = [...auditKeys.all, { organizationId: A, teamId: "t1" }, "list", {}];
    expect(wider.slice(0, 2)).not.toEqual([...scope]);
    const [, scopeSegment] = scope as unknown as [string, Record<string, unknown>];
    const [, widerSegment] = wider as [string, Record<string, unknown>];
    for (const [key, value] of Object.entries(scopeSegment)) {
      expect(widerSegment[key]).toBe(value as never);
    }
  });

  it("keeps the module root a prefix of every organization's keys", () => {
    for (const key of [auditKeys.list(A), auditKeys.list(B, { page: 2 })]) {
      expect(key.slice(0, auditKeys.all.length)).toEqual([...auditKeys.all]);
    }
  });
});

/** Raw and normalised inputs share a type, so only this shows that skipping the normaliser builds another key. */
describe("the list input normaliser", () => {
  it("makes a raw input and a normalised one two different keys", () => {
    expect(auditKeys.list("org-A", {})).not.toEqual(auditKeys.list("org-A", auditListInput()));
  });
});

const FEATURES = (await filesIn("packages/data/src/modules/*/keys.ts")).map((path) => ({
  path,
  feature: path.split("/")[4] ?? "",
}));

/** Folder names are unique, so two features cannot share a first segment and invalidate each other. */
describe("each feature's key factory", () => {
  it("starts every key with its folder's name", async () => {
    for (const { path, feature } of FEATURES) {
      const factories = Object.values(await import(`../../../${path}`)) as { all: unknown }[];
      expect({ path, all: factories.map((factory) => factory.all) }).toEqual({
        path,
        all: [[feature]],
      });
    }
  });
});

/** Probed on a synthetic feature so the test holds whatever modules a product keeps. */
describe("a feature's keys, checked by their type", () => {
  const all = ["widgets"] as const;
  const scope = (organizationId: string) => [...all, { organizationId }] as const;
  const widgetsKeys = {
    all,
    scope,
    detail: (organizationId: string, id: string) =>
      [...scope(organizationId), "detail", id] as const,
    image: { url: (id: string) => [...all, "image", id] as const },
  } satisfies FeatureKeys<"widgets">;

  it("keeps each key a literal tuple: `satisfies` checks the factory, never widens it", () => {
    const detail = widgetsKeys.detail("o", "i");
    expectType<
      Equal<
        typeof detail,
        readonly ["widgets", { readonly organizationId: string }, "detail", string]
      >
    >(true);
    expect(detail).toEqual(["widgets", { organizationId: "o" }, "detail", "i"]);
  });

  it("refuses an `all` of another feature, and a key, nested or not, built elsewhere", () => {
    const wrongAll = { all: ["other"] as const };
    // @ts-expect-error -- `all` is not ["widgets"]
    void (wrongAll satisfies FeatureKeys<"widgets">);
    const strayList = { all, list: () => ["other", "list"] as const };
    // @ts-expect-error -- list() starts with "other": checking `all` alone would let it pass
    void (strayList satisfies FeatureKeys<"widgets">);
    const strayGroup = { all, image: { url: () => ["other"] as const } };
    // @ts-expect-error -- image.url() starts with "other"
    void (strayGroup satisfies FeatureKeys<"widgets">);
    expect(widgetsKeys.image.url("i")).toEqual(["widgets", "image", "i"]);
  });

  it("reads a board, its files and its delivery again once a version is delivered or restored", () => {
    expect(REALTIME_STALE.version("o")).toEqual(
      expect.arrayContaining(
        [boardKeys, screenKeys, designKeys, commentsKeys, proposalsKeys].map((keys) =>
          keys.scope("o"),
        ),
      ),
    );
  });

  it("reads the projects again once what they count changed: an agent, a member, a share", () => {
    for (const subject of ["agent_link", "member", "share"] as const)
      expect([subject, REALTIME_STALE[subject]("o")]).toEqual([
        subject,
        expect.arrayContaining([projectKeys.scope("o")]),
      ]);
  });

  it("assembles every part's keys for a subject, and refuses a subject no part names", () => {
    const stale = staleBySubject({
      all: REALTIME_STALE,
      widgets: { member: (organizationId) => [widgetsKeys.scope(organizationId)] },
    });
    expect(stale.member("o")).toEqual([
      ...REALTIME_STALE.member("o"),
      ["widgets", { organizationId: "o" }],
    ]);
    // @ts-expect-error -- no part names what a change of organization (and the rest) leaves stale
    void (() => staleBySubject({ widgets: { member: () => [] } }));
  });
});
