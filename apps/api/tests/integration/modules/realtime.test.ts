import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { until } from "@app/testing/wait";
import type { RealtimeEvent } from "@app/types";
import { eq, sql } from "drizzle-orm";
import { member as memberTable, session as sessionTable } from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { recordAudits } from "../../../src/modules/audit";
import { announce, closeRealtime, setRealtimeTimings } from "../../../src/modules/realtime";
import { channelOf } from "../../../src/modules/realtime/channel";
import { currentHub, STREAMS_PER_ADDRESS } from "../../../src/modules/realtime/hub";
import { PAYLOAD_BOUND_BYTES } from "../../../src/modules/realtime/service";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import {
  db,
  deafenListeners,
  heldListeners,
  openListener,
  refuseListeners,
  resetDb,
  slowListeners,
  standingListeners,
  terminateListeners,
} from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  grantTo,
  insertTestOrganization,
  insertTestUser,
  removeMembership,
  type TestOrganization,
  type TestUser,
  testAddress,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { announces, type OpenedStream, openRealtime } from "../../helpers/realtime";
import { createTestApp } from "../../helpers/test-app";
import { realtimeIsolation } from "./realtime.isolation";

const app = createTestApp();

/** Short enough that a test sees a heartbeat, a standing check and a ping. */
const QUICK = { heartbeatMs: 150, pingEveryMs: 100, pingWithinMs: 400, lifetimeMs: 60_000 };

const opened: OpenedStream[] = [];
async function stream(): Promise<OpenedStream> {
  const s = await openRealtime(app);
  opened.push(s);
  return s;
}

async function signIn(user: TestUser, org: TestOrganization): Promise<void> {
  await setTestUser(user, createTestSession(user.id, { activeOrganizationId: org.id }));
}

/** Records a committed rename, an entry any member reads, and answers its id. */
async function renamed(org: TestOrganization): Promise<string> {
  const targetId = crypto.randomUUID();
  await withTransaction((tx) =>
    recordAudits(
      [
        {
          grant: grantTo(org.id),
          action: "organization.updated",
          actor: null,
          targetType: "organization",
          targetId,
          metadata: { fields: ["name"] },
        },
      ],
      tx,
    ),
  );
  return targetId;
}

/** An invitation to `email` recorded in `org`: an owner's or an admin's to read. */
async function invitedTo(org: TestOrganization, email = "x@example.com"): Promise<string> {
  const targetId = crypto.randomUUID();
  await withTransaction((tx) =>
    recordAudits(
      [
        {
          grant: grantTo(org.id),
          action: "member.invited",
          actor: null,
          targetType: "invitation",
          targetId,
          metadata: { email, role: "editor" },
        },
      ],
      tx,
    ),
  );
  return targetId;
}

/** Every payload notified on an organization's channel while `work` runs, and a moment after. */
async function notified(org: TestOrganization, work: () => Promise<void>): Promise<string[]> {
  const listener = openListener();
  const payloads: string[] = [];
  const marker = "__end__";
  let listened = false;
  await listener.listen(
    channelOf(grantTo(org.id)),
    (payload) => payloads.push(payload),
    () => {
      listened = true;
    },
  );
  await until("the test's own listener", () => listened);
  await work();
  // A marker notified after the work: once it arrives, every earlier one has.
  await db.execute(sql`select pg_notify(${channelOf(grantTo(org.id))}, ${marker})`);
  await until("the marker", () => payloads.includes(marker));
  await listener.end();
  return payloads.filter((payload) => payload !== marker);
}

let alice: TestUser;
let orgA: TestOrganization;

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  await setRealtimeTimings(QUICK);
  alice = await insertTestUser();
  orgA = await insertTestOrganization(alice.id, "owner");
  await signIn(alice, orgA);
});

afterEach(async () => {
  deafenListeners(false);
  slowListeners(0);
  refuseListeners(0);
  for (const s of opened.splice(0)) await s.close();
  // Back to the preload's, which every other file runs under.
  await setRealtimeTimings({ lifetimeMs: 300, heartbeatMs: 100 });
});

describe("realtime: what a stream carries", () => {
  it("opens on ready, then carries its organization's change by action and id, without its content", async () => {
    const s = await stream();
    expect(s.status).toBe(200);
    expect(s.headers.get("content-type")).toContain("text/event-stream");
    expect(await s.next()).toEqual({ type: "ready" });
    // Written right after ready: the channel was listened before it.
    const id = await invitedTo(orgA, "secret@example.com");
    const seen = await s.until((event) => announces(event, "member.invited", id));
    const changed = seen.at(-1) as Extract<RealtimeEvent, { type: "changed" }>;
    expect(changed.changes).toEqual(
      expect.arrayContaining([{ action: "member.invited", ids: [id], boards: null }]),
    );
    expect(JSON.stringify(seen)).not.toContain("secret@example.com");
  });

  it("never carries another organization's change, and two streams of one channel both hear it", async () => {
    const bob = await insertTestUser();
    const orgB = await insertTestOrganization(bob.id, "owner");
    await signIn(bob, orgB);
    const ofB = await stream();
    const otherOfB = await stream();
    expect(await ofB.next()).toEqual({ type: "ready" });
    expect(await otherOfB.next()).toEqual({ type: "ready" });
    await otherOfB.close();

    const inA = await renamed(orgA);
    const inB = await renamed(orgB);
    const seen = await ofB.until((event) => announces(event, "organization.updated", inB));
    expect(seen.some((event) => announces(event, "organization.updated", inA))).toBe(false);
  });

  it("announces nothing for a write rolled back", async () => {
    const payloads = await notified(orgA, async () => {
      await withTransaction(async (tx) => {
        await recordAudits(
          [
            {
              grant: grantTo(orgA.id),
              action: "organization.updated",
              actor: null,
              targetType: "organization",
              targetId: orgA.id,
              metadata: { fields: ["name"] },
            },
          ],
          tx,
        );
        throw new Error("rolled back");
      }).catch(() => undefined);
    });
    expect(payloads).toEqual([]);
  });

  it("announces a transaction of many entries once, and 10 000 of them, in ten calls, once under the bound", async () => {
    const entry = (i: number) => ({
      grant: grantTo(orgA.id),
      action: "organization.updated" as const,
      actor: null,
      targetType: "organization" as const,
      targetId: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`,
      metadata: { fields: ["name" as const] },
    });
    const payloads = await notified(orgA, async () => {
      await withTransaction(async (tx) => {
        await recordAudits([entry(1), entry(2)], tx);
        await recordAudits([entry(3)], tx);
      });
    });
    expect(payloads).toHaveLength(1);
    expect(JSON.parse(payloads[0] as string).c[0][1]).toHaveLength(3);

    const many = await notified(orgA, async () => {
      await withTransaction(async (tx) => {
        // A fork's job recording 10 000 entries, a thousand a call.
        for (let call = 0; call < 10; call++)
          await recordAudits(
            Array.from({ length: 1000 }, (_, i) => entry(call * 1000 + i)),
            tx,
          );
      });
    });
    expect(many).toHaveLength(1);
    expect(new TextEncoder().encode(many[0]).length).toBeLessThanOrEqual(PAYLOAD_BOUND_BYTES);
    expect(JSON.parse(many[0] as string)).toEqual({ c: [["organization.updated", null, null]] });
  });

  it("names the boards a change reached past the bound of its ids, and drops them past their own", async () => {
    const grant = grantTo(orgA.id);
    const uuid = (i: number) => `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;
    const [board, projectId] = [uuid(1), uuid(2)];
    const told = async (changes: Parameters<typeof announce>[0]) => {
      const [payload = ""] = await notified(orgA, () =>
        withTransaction(async () => announce(changes)),
      );
      expect(new TextEncoder().encode(payload).length).toBeLessThanOrEqual(PAYLOAD_BOUND_BYTES);
      return JSON.parse(payload).c;
    };
    const written = Array.from({ length: 300 }, (_, i) => ({
      grant,
      action: "screen.changed",
      targetId: uuid(i),
      boards: [{ id: board, projectId }],
    }));
    expect(await told(written)).toEqual([["screen.changed", null, [[projectId, [board]]]]]);
    // One that does not say its board leaves the action to any of the organization's.
    const unsaid = { ...written[1], grant, action: "screen.changed", boards: null };
    expect(await told([...written.slice(0, 1), unsaid])).toEqual([
      ["screen.changed", [uuid(0), uuid(1)], null],
    ]);
    const everywhere = Array.from({ length: 300 }, (_, i) => ({ id: uuid(i), projectId }));
    expect(await told([{ grant, action: "variables.written", boards: everywhere }])).toEqual([
      ["variables.written", null, null],
    ]);
  });

  it("shows a member no member.* change, an admin every one, and a member made admin from then on", async () => {
    const carol = await insertTestUser();
    await addTestMember(orgA.id, carol.id, "editor");
    const dave = await insertTestUser();
    await addTestMember(orgA.id, dave.id, "admin");
    await signIn(carol, orgA);
    const ofMember = await stream();
    await signIn(dave, orgA);
    const ofAdmin = await stream();
    expect(await ofMember.next()).toEqual({ type: "ready" });
    expect(await ofAdmin.next()).toEqual({ type: "ready" });

    const invite = async (targetId: string) =>
      withTransaction((tx) =>
        recordAudits(
          [
            {
              grant: grantTo(orgA.id),
              action: "member.invited",
              actor: null,
              targetType: "invitation",
              targetId,
              metadata: { email: "x@example.com", role: "editor" },
            },
          ],
          tx,
        ),
      );
    const first = crypto.randomUUID();
    await invite(first);
    await ofAdmin.until((event) => announces(event, "member.invited", first));
    // A change any member reads, after it: once it reaches the member, the first had too.
    const after = await renamed(orgA);
    const memberSaw = await ofMember.until((event) =>
      announces(event, "organization.updated", after),
    );
    expect(memberSaw.some((event) => announces(event, "member.invited"))).toBe(false);

    await db.update(memberTable).set({ role: "admin" }).where(eq(memberTable.userId, carol.id));
    await withTransaction((tx) =>
      recordAudits(
        [
          {
            grant: grantTo(orgA.id),
            action: "member.role_changed",
            actor: null,
            targetType: "member",
            targetId: carol.id,
            metadata: { from: "editor", to: "admin" },
          },
        ],
        tx,
      ),
    );
    const second = crypto.randomUUID();
    await invite(second);
    await ofMember.until((event) => announces(event, "member.invited", second));
  });

  it("ends a removed member's stream at the removal it is not shown, and an ended session's at its next check", async () => {
    // No heartbeat before the test ends: only the removal's own check can end it.
    await setRealtimeTimings({ ...QUICK, heartbeatMs: 60_000 });
    const carol = await insertTestUser();
    await addTestMember(orgA.id, carol.id, "editor");
    await signIn(carol, orgA);
    const removed = await stream();
    expect(await removed.next()).toEqual({ type: "ready" });
    await removeMembership(carol.id, orgA.id);
    await withTransaction((tx) =>
      recordAudits(
        [
          {
            grant: grantTo(orgA.id),
            action: "member.removed",
            actor: null,
            targetType: "member",
            targetId: carol.id,
            metadata: { email: "c@example.com", role: "editor" },
          },
        ],
        tx,
      ),
    );
    const rest = await removed.until(() => false);
    expect(rest.some((event) => event.type === "changed")).toBe(false);

    await setRealtimeTimings(QUICK);
    await signIn(alice, orgA);
    const signedOut = await stream();
    expect(await signedOut.next()).toEqual({ type: "ready" });
    await db.delete(sessionTable).where(eq(sessionTable.userId, alice.id));
    // No event at all: the next heartbeat's check ends it.
    expect(await signedOut.until(() => false)).toEqual([]);
  });

  it("ends a stream once its life is over", async () => {
    await setRealtimeTimings({ ...QUICK, heartbeatMs: 10_000, lifetimeMs: 200 });
    const s = await stream();
    expect(await s.until(() => false)).toEqual([{ type: "ready" }]);
  });
});

describe("realtime: bounds and stops", () => {
  it("ends the streams when a ping is never heard, refuses new ones 503, then serves again", async () => {
    const s = await stream();
    expect(await s.next()).toEqual({ type: "ready" });
    // What a re-listen that failed in silence leaves: pings sent, none heard.
    deafenListeners(true);
    const before = await s.until(() => false);
    expect(before.every((event) => event.type === "heartbeat")).toBe(true);
    const refused = await stream();
    expect(refused.status).toBe(503);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    deafenListeners(false);
    await until("a stream served again", async () => {
      const probe = await openRealtime(app);
      const ok = probe.status === 200;
      await probe.close();
      return ok;
    });
  });

  // The listener lives as long as the process: its lines belong to no request.
  it("logs its listener's failure under no request, though a stream's request opened it", async () => {
    const lines: string[] = [];
    const errors = spyOn(console, "error").mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    try {
      const s = await stream();
      expect(await s.next()).toEqual({ type: "ready" });
      deafenListeners(true);
      await until("the missed ping logged", () =>
        lines.some((line) => line.includes("missed its ping")),
      );
    } finally {
      errors.mockRestore();
    }
    const line = lines.find((each) => each.includes("missed its ping")) ?? "";
    for (const field of ["requestId", "userId", "organizationId", alice.id, orgA.id])
      expect(line).not.toContain(field);
  });

  it("serves again once the listener it opens anew listens, however long after its next ping was due", async () => {
    const s = await stream();
    expect(await s.next()).toEqual({ type: "ready" });
    // The new listener is slower than the next ping and faster than a ping's
    // wait. A ping sent meanwhile has no listener, so its silence is not the
    // new listener's fault.
    slowListeners(QUICK.pingEveryMs * 2.5);
    deafenListeners(true);
    await s.until(() => false);
    deafenListeners(false);
    await until(
      "a stream served again",
      async () => {
        const probe = await openRealtime(app);
        const ok = probe.status === 200;
        await probe.close();
        return ok;
      },
      { timeoutMs: 3_000 },
    );
  });

  it("opens its listener again at each ping's turn while the database refuses it, then serves again", async () => {
    const s = await stream();
    expect(await s.next()).toEqual({ type: "ready" });
    // Refused twice: with no listener no ping is sent, so each ping's turn retries.
    refuseListeners(2);
    deafenListeners(true);
    await s.until(() => false);
    deafenListeners(false);
    await until(
      "a stream served again",
      async () => {
        const probe = await openRealtime(app);
        const ok = probe.status === 200;
        await probe.close();
        return ok;
      },
      { timeoutMs: 3_000 },
    );
  });

  it("ends a listener the database refused, and one that listened for a hub closed meanwhile", async () => {
    // Counted from what stands as the case starts: another file's listener is not this one's.
    const before = standingListeners();
    const s = await stream();
    expect(await s.next()).toEqual({ type: "ready" });
    expect(standingListeners()).toBe(before + 1);
    refuseListeners(2);
    deafenListeners(true);
    await s.until(() => false);
    deafenListeners(false);
    // Each refused listener was ended: the one that listens stands alone.
    await until(
      "the hub's one listener",
      async () => {
        const probe = await openRealtime(app);
        const ok = probe.status === 200;
        await probe.close();
        return ok && standingListeners() === before + 1;
      },
      { timeoutMs: 3_000 },
    );

    // A hub closed while its listener opens ends that listener once it listened.
    await setRealtimeTimings(QUICK);
    await until("no listener", () => standingListeners() === before);
    // Long enough to listen that the hub is closed well before it does.
    slowListeners(600);
    const opening = openRealtime(app);
    await until("a listener opening", () => standingListeners() === before + 1, { intervalMs: 10 });
    await setRealtimeTimings(QUICK);
    const late = await opening;
    expect(late.status).toBe(503);
    await late.close();
    await until("no listener left by the closed hub", () => standingListeners() === before);
  });

  it("answers a sixth stream of one person 429 with Retry-After", async () => {
    for (let i = 0; i < 5; i++) expect((await stream()).status).toBe(200);
    const sixth = await stream();
    expect(sixth.status).toBe(429);
    expect(sixth.refusal?.code).toBe("RATE_LIMITED");
    expect(Number(sixth.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("answers a stream past its address's 429 whoever asks, an IPv6 host by its /64, and bounds no unknown address", async () => {
    const from = async (address?: string) => {
      const s = await openRealtime(app, address ? { "x-forwarded-for": address } : {});
      opened.push(s);
      return s;
    };
    // As many accounts as one address may hold streams for, each its own person's.
    const held = (userId: string, address: string | null) => ({
      userId,
      address: address === null ? null : testAddress(address),
      end() {},
    });
    for (let i = 0; i < STREAMS_PER_ADDRESS; i++)
      await currentHub().admit(held(`account-${i}`, `2001:db8:0:1::${(i + 1).toString(16)}`));
    for (let i = 0; i <= STREAMS_PER_ADDRESS; i++)
      await currentHub().admit(held(`nobody-knows-${i}`, null));

    // Another account of the same host, another address of its /64.
    const refused = await from("2001:db8:0:1:ffff::1");
    expect(refused.status).toBe(429);
    expect(refused.refusal?.code).toBe("RATE_LIMITED");
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    // Everyone else is served: another /64, an IPv4 address, an address nothing names.
    expect((await from("2001:db8:0:2::1")).status).toBe(200);
    expect((await from("203.0.113.7")).status).toBe(200);
    expect((await from()).status).toBe(200);
  });

  it("counts a companion stream (a board's room) against its address, never against its person's five", async () => {
    const hub = currentHub();
    const companion = (userId: string, address: string) => ({
      userId,
      address: testAddress(address),
      companion: true as const,
      end() {},
    });
    // A person's five streams leave room for their boards' rooms.
    for (let i = 0; i < 5; i++) expect((await stream()).status).toBe(200);
    const [me] = await db.select().from(sessionTable).limit(1);
    await hub.admit(companion(me?.userId ?? "", "2001:db8:0:9::1"));
    // An address full of rooms takes no stream more, a room or not.
    for (let i = 0; i < STREAMS_PER_ADDRESS; i++)
      await hub.admit(companion(`account-${i}`, `2001:db8:0:1::${(i + 1).toString(16)}`));
    const refused = await openRealtime(app, { "x-forwarded-for": "2001:db8:0:1:ffff::1" });
    opened.push(refused);
    expect(refused.status).toBe(429);
    await expect(hub.admit(companion("one-more", "2001:db8:0:1::ffff"))).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });

  it("ends every stream at closeRealtime(), and answers one asked after it 503", async () => {
    const s = await stream();
    expect(await s.next()).toEqual({ type: "ready" });
    await closeRealtime();
    expect(await s.until(() => false)).toEqual([]);
    const late = await stream();
    expect(late.status).toBe(503);
    expect(late.refusal?.code).toBe("SERVICE_UNAVAILABLE");
    expect(Number(late.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("realtime: the listening connection, on Postgres", () => {
  /** This database's listeners dropped, as a lost connection drops them: one at least listened. */
  const dropListeners = async () => expect(await terminateListeners()).toBeGreaterThan(0);

  it("ends every stream once its connection was replaced, and a new one opens and hears", async () => {
    const s = await stream();
    expect(await s.next()).toEqual({ type: "ready" });
    await dropListeners();
    // What was announced in the gap is lost: the stream ends, its client reopens.
    expect((await s.until(() => false)).some((event) => event.type === "changed")).toBe(false);
    let reopened: OpenedStream | null = null;
    await until("a stream served again", async () => {
      const probe = await stream();
      if (probe.status === 200) reopened = probe;
      else await probe.close();
      return probe.status === 200;
    });
    const again = reopened as unknown as OpenedStream;
    expect(await again.next()).toEqual({ type: "ready" });
    const id = await renamed(orgA);
    await again.until((event) => announces(event, "organization.updated", id));
  });

  it("leaves no listener of a stream ended after a reconnection", async () => {
    const s = await stream();
    expect(await s.next()).toEqual({ type: "ready" });
    // The control: the count sees the open stream's listener.
    expect(heldListeners(channelOf(grantTo(orgA.id)))).toBeGreaterThan(0);
    await dropListeners();
    await s.until(() => false);
    await s.close();
    await renamed(orgA);
    await until(
      "its channel listened by nobody",
      () => heldListeners(channelOf(grantTo(orgA.id))) === 0,
    );
  });

  it("ends no stream while the pool is saturated and pings wait", async () => {
    const s = await stream();
    expect(await s.next()).toEqual({ type: "ready" });
    const sleepers = Array.from({ length: 10 }, () =>
      db.execute(sql`select pg_sleep(1.5)`).catch(() => undefined),
    );
    await Promise.all(sleepers);
    const heartbeat = await s.until((event) => event.type === "heartbeat");
    expect(heartbeat.at(-1)).toEqual({ type: "heartbeat" });
  });
});

describeIsolation(realtimeIsolation);
