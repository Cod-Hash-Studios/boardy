import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runsTitled } from "@app/testing/test-calls";
import { NOTIFICATION_CHANNELS } from "@app/types/modules/notifications/enums";
import { onDemandJobs, wakeJobs, workerJobs } from "../../src/jobs/worker-jobs";
import {
  type DeliveryOutcome,
  SKIP_REASONS,
  type SkipReason,
} from "../../src/modules/notifications/queries";
import { API_ROOT } from "../helpers/paths";

/**
 * A withdrawal (an unsubscribe, a removed device, a deleted account, a cancelled
 * broadcast...) must stop every path that acts later. Paths are read from the
 * job registries, the channels and the realtime stream, and each names the test
 * proving each withdrawal, or why none applies. `SKIP_REASONS` forces a new reason to be placed here.
 */

/** `<test file> › <title>`: the test proving a path honours a withdrawal. */
type Proof = `${string} › ${string}`;

type LaterPath = { withdrawals: Record<string, Proof> } | { none: string };

const DELIVERY = "tests/integration/modules/notifications-delivery.test.ts";
const DRAIN = "tests/integration/modules/notifications-drain.test.ts";
const CASCADE =
  "tests/unit/db/tables.test.ts › keys every uuid column to the row it names, a person's cascading or setting null";

export const LATER_PATHS: Record<string, LaterPath> = {
  cleanup: { none: "deletes what expired; it is itself what a withdrawal's rows end by" },
  "stats-rollup": { none: "counts the days already written; an account deleted takes its days" },
  "organization-purge": { none: "the organization's deletion itself" },
  "archives-purge": {
    none: "purges what waited 30 days; a restore before it takes the entry, which it then skips",
  },
  "notifications.drain-email": {
    withdrawals: {
      unsubscribed: `${DRAIN} › is skipped, never sent, once a one-click unsubscribe turned its type's email off`,
      "address-stopped": `${DRAIN} › is skipped, never sent, once its address was stopped`,
      "broadcast-cancelled": `${DRAIN} › leased at the cancel, then refused for now, is skipped: no later run sends it`,
      "membership-removed": `${DELIVERY} › skips a send whose person left the organization between its plan and its send`,
      "account-deleted": CASCADE,
    },
  },
  // Shared claim code is proven on email above; these are push's own withdrawals.
  "notifications.drain-push": {
    withdrawals: {
      unsubscribed: `${DRAIN} › is skipped on push too, each device's row, once the person turned the channel off`,
      "account-deleted": CASCADE,
    },
  },
  "broadcasts-due": {
    withdrawals: {
      "broadcast-cancelled":
        "tests/integration/modules/broadcasts-races.test.ts › stops at a cancel committed while it waited on the broadcast's row",
    },
  },
  "ai-runs": {
    none: "settles a vendor's run already paid; its subject's deletion is deleteSubject()'s",
  },
  "ai.run-check": {
    none: "settles a vendor's run already paid; its subject's deletion is deleteSubject()'s",
  },
  "auth.analytics-erasure": { none: "the account deletion's own erasure at the vendor" },
  "hosted.erase": {
    none: "the account deletion's own erasure of the person's hosted agent (hosted.test.ts)",
  },
  "comments.attach": {
    none: "names an element in a thread's own screen, or nothing once either is gone",
  },
  "proposals.draw-image": {
    none: "draws a live proposal on its screen, or nothing once either is gone",
  },
  "screens-exports-sweep": { none: "deletes the exports past their 24 hours" },
  "screens.draw-image": {
    none: "draws a screen's newest revision, or nothing once it is archived or gone",
  },
  "screens.draw-slow-image": {
    none: "draws a screen's newest revision, or nothing once it is archived or gone",
  },
  "screens.draw-preview": { none: "draws a live board's first page, or nothing once it is gone" },
  "screens.draw-section": { none: "draws a live section's screens, or nothing once it is gone" },
  "screens.record-clip": {
    none: "records what moves in a shown screen's drawing, or nothing once it is archived or gone",
  },
  "screens.export": {
    none: "packs its maker's export, which a deleted account or board takes with it by its keys",
  },
  "notifications.deliver": {
    withdrawals: {
      "membership-removed": `${DELIVERY} › skips every channel of a person who left the organization since, and of stored parameters its type refuses`,
      "account-deleted": CASCADE,
    },
  },
  email: {
    withdrawals: {
      unsubscribed: `${DRAIN} › is skipped, never sent, once a one-click unsubscribe turned its type's email off`,
      "address-stopped": `${DRAIN} › is skipped, never sent, once its address was stopped`,
    },
  },
  push: {
    withdrawals: {
      "device-removed":
        "tests/integration/modules/devices.test.ts › deletes the device of the session an explicit sign-out ends, and no other",
    },
  },
  in_app: { none: "written to the inbox at its plan; a deletion of the person takes it" },
  "POST /api/v1/realtime": {
    withdrawals: {
      "membership-removed":
        "tests/integration/modules/realtime.test.ts › ends a removed member's stream at the removal it is not shown, and an ended session's at its next check",
      "session-ended":
        "tests/integration/modules/realtime.test.ts › ends a removed member's stream at the removal it is not shown, and an ended session's at its next check",
    },
  },
};

/** Skip reasons that are a person's or an operator's withdrawal. */
const WITHDRAWN_BY: Partial<Record<SkipReason, string>> = {
  preference: "unsubscribed",
  address_stopped: "address-stopped",
  left_organization: "membership-removed",
  cancelled: "broadcast-cancelled",
};
/** Skip reasons that are a fault of the row or the deployment. */
const NOT_WITHDRAWALS: ReadonlySet<SkipReason> = new Set<SkipReason>([
  "unconfigured",
  "unknown_type",
  "invalid_params",
  "no_address",
  "no_device",
]);

function declaredPaths(): string[] {
  return [
    ...workerJobs().map((job) => job.name),
    ...onDemandJobs().map((job) => job.name),
    ...wakeJobs().map((job) => job.name),
    ...NOTIFICATION_CHANNELS,
    "POST /api/v1/realtime",
  ].sort();
}

export function unplaced(paths: readonly string[], record: Record<string, LaterPath>): string[] {
  return [
    ...paths.filter((path) => !(path in record)).map((path) => `${path}: unplaced`),
    ...Object.keys(record)
      .filter((path) => !paths.includes(path))
      .map((path) => `${path}: no such path`),
  ];
}

const PLANTED_PROOFS = [
  "/** A proof that runs, and three that do not. */",
  'it("a proof that runs", () => expect(1).toBe(1));',
  'it.skip("a skipped proof", () => expect(1).toBe(1));',
  'it.todo("a proof to write");',
  '// it("a commented proof", () => expect(1).toBe(1));',
].join("\n");

const fromDisk = (file: string) => readFileSync(join(API_ROOT, file), "utf8");

function unproven(
  record: Record<string, LaterPath>,
  sourceOf: (file: string) => string = fromDisk,
): string[] {
  return Object.values(record).flatMap((path) =>
    "withdrawals" in path
      ? Object.values(path.withdrawals).filter((proof) => {
          const [file = "", title = ""] = proof.split(" › ");
          return !runsTitled(file, sourceOf(file), title);
        })
      : [],
  );
}

const unplacedReasons = (reasons: readonly string[]): string[] =>
  reasons.filter(
    (reason) => !(reason in WITHDRAWN_BY) && !NOT_WITHDRAWALS.has(reason as SkipReason),
  );

describe("every later path honours the withdrawals that concern it", () => {
  it("refuses a reason no table places, and a skip whose reason SKIP_REASONS lacks", () => {
    expect(unplacedReasons([...SKIP_REASONS, "planted_reason"])).toEqual(["planted_reason"]);
    // @ts-expect-error a skipped delivery's reason is one of SKIP_REASONS
    const planted: DeliveryOutcome = { status: "skipped", reason: "planted" };
    expect(SKIP_REASONS).not.toContain(planted.reason as SkipReason);
  });

  it("places every job, channel and stream, and nothing else", () => {
    expect(declaredPaths().length).toBeGreaterThan(0);
    expect(unplaced(declaredPaths(), LATER_PATHS)).toEqual([]);
  });

  it("refuses a job no entry places", () => {
    expect(unplaced([...declaredPaths(), "planted.job"], LATER_PATHS)).toEqual([
      "planted.job: unplaced",
    ]);
  });

  it("names, for each pair, a test that runs", () => {
    expect(unproven(LATER_PATHS)).toEqual([]);
  });

  it("refuses a proof no test that runs holds: written nowhere, skipped, to do, commented", () => {
    const titles = [
      "a proof that runs",
      "a test no one wrote",
      "a skipped proof",
      "a proof to write",
      "a commented proof",
    ];
    const record: Record<string, LaterPath> = {
      planted: {
        withdrawals: Object.fromEntries(
          titles.map((title) => [title, `planted.test.ts › ${title}` as Proof]),
        ),
      },
    };
    expect(unproven(record, () => PLANTED_PROOFS)).toEqual(
      titles.slice(1).map((title) => `planted.test.ts › ${title}`),
    );
  });

  it("places every reason a delivery is skipped for, each withdrawal the drain's", () => {
    expect(unplacedReasons(SKIP_REASONS)).toEqual([]);
    const drain = LATER_PATHS["notifications.drain-email"];
    const held = drain && "withdrawals" in drain ? Object.keys(drain.withdrawals) : [];
    expect(Object.values(WITHDRAWN_BY).filter((kind) => !held.includes(kind))).toEqual([]);
  });
});
