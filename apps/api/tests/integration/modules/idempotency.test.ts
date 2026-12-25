import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { LIMITS } from "@app/types";
import { sql } from "drizzle-orm";
import { describeRoute } from "hono-openapi";
import { AppError } from "../../../src/common/errors";
import { errorResponses } from "../../../src/common/openapi";
import { idempotencyKey, user } from "../../../src/db/schema";
import { afterCommit, withTransaction } from "../../../src/db/tenant";
import { auth } from "../../../src/modules/auth";
import { defineRoute } from "../../../src/modules/idempotency";
import { fingerprintOf } from "../../../src/modules/idempotency/service";
import { expectError, expectFail } from "../../helpers/assertions";
import {
  clearTestUser,
  inSessionOrganization,
  setTestUser,
  signInMember,
} from "../../helpers/auth-mock";
import { db, resetDb, whileLocked } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  createTestUser,
  insertTestOrganization,
  insertTestUser,
  type TestUser,
} from "../../helpers/factories";
import { POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/**
 * Routes of no module, so removing the example module keeps these tests.
 * Each route counts the work it does.
 */
const app = createTestApp();
let worked = 0;
let release: (() => void) | null = null;
let entered: (() => void) | null = null;

app.post(
  "/api/v1/probe/create",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  (c) => {
    worked += 1;
    return c.json({ data: { n: worked } }, 201);
  },
);
// Refused before any work unless the body says `ready`: a refusal below 500, its code documented.
app.post(
  "/api/v1/probe/checked",
  describeRoute({ responses: errorResponses("NOT_FOUND") }),
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  async (c) => {
    const body = (await c.req.json()) as { ready?: boolean };
    if (!body.ready) throw new AppError("not ready", "NOT_FOUND");
    worked += 1;
    return c.json({ data: { n: worked } }, 201);
  },
);
app.post(
  "/api/v1/probe/located",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  (c) => {
    worked += 1;
    c.header("Location", `/api/v1/probe/${worked}`);
    c.header("X-Not-Replayed", "1");
    return c.json({ data: { n: worked } }, 201);
  },
);
// A person's own operation, outside any organization.
app.post(
  "/api/v1/probe/personal",
  auth,
  defineRoute({ idempotencyKey: "optional" }, "person"),
  (c) => {
    worked += 1;
    return c.json({ data: { n: worked } }, 201);
  },
);
app.post(
  "/api/v1/probe/other",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  (c) => {
    worked += 1;
    return c.json({ data: { n: worked } }, 201);
  },
);
app.post(
  "/api/v1/probe/required",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "required" }),
  (c) => {
    worked += 1;
    return c.json({ data: null }, 201);
  },
);
app.post(
  "/api/v1/probe/fault",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  () => {
    worked += 1;
    throw new Error("failed after its effect");
  },
);
app.post(
  "/api/v1/probe/secret",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional", shownOnce: ["secret", "links.*.token"] }),
  (c) => {
    worked += 1;
    return c.json(
      {
        data: { id: "k", secret: "s3cr3t", links: [{ token: "t0k3n", label: "a" }] },
      },
      201,
    );
  },
);
app.post(
  "/api/v1/probe/slow",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  async (c) => {
    entered?.();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    worked += 1;
    return c.json({ data: null }, 201);
  },
);

// Work in the database, as a module's service writes it: in a transaction of its own.
const writeOne = () => withTransaction((tx) => tx.insert(user).values(createTestUser()));
app.post(
  "/api/v1/probe/write",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  async (c) => {
    await writeOne();
    worked += 1;
    return c.json({ data: null }, 201);
  },
);
app.post(
  "/api/v1/probe/write-fault",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  async () => {
    await writeOne();
    worked += 1;
    throw new Error("failed after its write");
  },
);

// Aborts the first attempt after its write, as a deadlock does.
let aborts = 0;
app.post(
  "/api/v1/probe/aborted",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  async (c) => {
    await writeOne();
    if (aborts > 0) {
      aborts -= 1;
      await withTransaction((tx) =>
        tx.execute(
          sql.raw(
            "do $$ begin raise exception 'deadlock detected' using errcode = '40P01'; end $$",
          ),
        ),
      );
    }
    worked += 1;
    return c.json({ data: null }, 201);
  },
);
// Committed, then a side effect handed to afterCommit fails.
app.post(
  "/api/v1/probe/after",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  async (c) => {
    await withTransaction(async (tx) => {
      await tx.insert(user).values(createTestUser());
      afterCommit(() => {
        throw new Error("the notification failed");
      });
    });
    worked += 1;
    return c.json({ data: null }, 201);
  },
);

const keyed = (key: string) => withAuth({ headers: { "Idempotency-Key": key } });

const users = async () => (await db.select({ id: user.id }).from(user)).length;

/** Fails the statement that records an answer, as a crash after the work would. */
async function refuseAnswers(refused: boolean): Promise<void> {
  const statements = refused
    ? [
        "create function refuse_answer() returns trigger language plpgsql as $$ begin raise exception 'answer refused'; end $$",
        "create trigger refuse_answer before update on idempotency_key for each row execute function refuse_answer()",
      ]
    : [
        "drop trigger if exists refuse_answer on idempotency_key",
        "drop function if exists refuse_answer()",
      ];
  for (const statement of statements) await db.execute(sql.raw(statement));
}

describe("defineRoute with an Idempotency-Key", () => {
  let signedIn: TestUser;
  let userId = "";
  let organizationId = "";

  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    worked = 0;
    const { user, org } = await signInMember();
    signedIn = user;
    userId = user.id;
    organizationId = org.id;
  });

  it("does the work once for two requests with one key", async () => {
    const first = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("one"));
    const again = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("one"));
    expect(worked).toBe(1);
    expect(again.status).toBe(201);
    expect(again.json).toEqual(first.json);
    expect(again.raw.headers.get("idempotent-replayed")).toBe("true");
  });

  it("replays the headers of the answer that describe it, its Location among them", async () => {
    const first = await POST(app, "/api/v1/probe/located", {}, keyed("located"));
    const again = await POST(app, "/api/v1/probe/located", {}, keyed("located"));
    expect(worked).toBe(1);
    expect(first.raw.headers.get("location")).toBe("/api/v1/probe/1");
    expect(again.raw.headers.get("location")).toBe("/api/v1/probe/1");
    expect(again.raw.headers.get("x-not-replayed")).toBeNull();
  });

  it("keys a person's own operation to the person, whichever organization is active", async () => {
    await POST(app, "/api/v1/probe/personal", {}, keyed("mine"));
    // The same person, the same key, after switching organization.
    const other = await insertTestOrganization(userId);
    await setTestUser(signedIn, createTestSession(userId, { activeOrganizationId: other.id }));
    const again = await POST(app, "/api/v1/probe/personal", {}, keyed("mine"));
    expect(again.raw.headers.get("idempotent-replayed")).toBe("true");
    expect(worked).toBe(1);
  });

  it("does the work for every request without a key", async () => {
    await POST(app, "/api/v1/probe/create", { a: 1 }, withAuth());
    await POST(app, "/api/v1/probe/create", { a: 1 }, withAuth());
    expect(worked).toBe(2);
  });

  it("binds the key to the request, whatever order its fields come in", async () => {
    await POST(app, "/api/v1/probe/create", { a: 1, b: 2 }, keyed("order"));
    const reordered = await POST(app, "/api/v1/probe/create", { b: 2, a: 1 }, keyed("order"));
    expect(reordered.raw.headers.get("idempotent-replayed")).toBe("true");
    const other = await POST(app, "/api/v1/probe/create", { a: 2, b: 2 }, keyed("order"));
    expect(other.status).toBe(422);
    expectFail(other.json, "IDEMPOTENCY_KEY_REUSED");
    expect(worked).toBe(1);
  });

  it("keeps one route's key from answering another route", async () => {
    await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("route"));
    const other = await POST(app, "/api/v1/probe/other", { a: 1 }, keyed("route"));
    expect(other.status).toBe(201);
    expect(other.json).toMatchObject({ data: { n: 2 } });
    expect(worked).toBe(2);
  });

  /**
   * The same key from another person, or another organization, is a new
   * request. Replaying would hand them someone else's answer.
   */
  it("keeps one person's key from answering another member of the organization", async () => {
    const first = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("shared"));
    expect(first.json).toEqual({ data: { n: 1 } });

    const colleague = await insertTestUser();
    await addTestMember(organizationId, colleague.id);
    await setTestUser(
      colleague,
      createTestSession(colleague.id, { activeOrganizationId: organizationId }),
    );
    const theirs = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("shared"));
    expect(theirs.status).toBe(201);
    expect(theirs.raw.headers.get("idempotent-replayed")).toBeNull();
    expect(theirs.json).toEqual({ data: { n: 2 } });
    expect(worked).toBe(2);
  });

  it("keeps a person's key in one organization from answering them in another", async () => {
    const first = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("shared"));
    expect(first.json).toEqual({ data: { n: 1 } });

    const elsewhere = await insertTestOrganization(userId);
    await setTestUser(signedIn, createTestSession(userId, { activeOrganizationId: elsewhere.id }));
    const there = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("shared"));
    expect(there.status).toBe(201);
    expect(there.raw.headers.get("idempotent-replayed")).toBeNull();
    expect(there.json).toEqual({ data: { n: 2 } });
    expect(worked).toBe(2);
  });

  it("refuses a request without the key a route requires, before any work", async () => {
    const { status, json } = await POST(app, "/api/v1/probe/required", {}, withAuth());
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
    expect(json.issues?.map(({ in: at, pointer }) => ({ in: at, pointer }))).toEqual([
      { in: "header", pointer: "/idempotency-key" },
    ]);
    expect(worked).toBe(0);
  });

  it("reads the key quoted or bare as one key", async () => {
    await POST(app, "/api/v1/probe/create", { a: 1 }, keyed('"quoted"'));
    const bare = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("quoted"));
    expect(bare.raw.headers.get("idempotent-replayed")).toBe("true");
    expect(worked).toBe(1);
  });

  it("refuses a malformed key with 400 before any work", async () => {
    for (const key of ['"', 'a"b', "", "x".repeat(256), "é"]) {
      const { status, json } = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed(key));
      expect(status).toBe(400);
      expectFail(json, "VALIDATION_ERROR");
      expect(json.issues?.map(({ in: at, pointer }) => ({ in: at, pointer }))).toEqual([
        { in: "header", pointer: "/idempotency-key" },
      ]);
    }
    expect(worked).toBe(0);
  });

  it("frees the key of a request refused before any work, so the corrected one does it", async () => {
    const refused = await POST(app, "/api/v1/probe/checked", { ready: false }, keyed("fixed"));
    expect(refused.status).toBe(404);
    const corrected = await POST(app, "/api/v1/probe/checked", { ready: true }, keyed("fixed"));
    expect(corrected.status).toBe(201);
    expect(corrected.raw.headers.get("idempotent-replayed")).toBeNull();
    expect(worked).toBe(1);
  });

  it("answers 409 while the first request with the key is in flight", async () => {
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const first = POST(app, "/api/v1/probe/slow", {}, keyed("slow"));
    await inside;
    const meanwhile = await POST(app, "/api/v1/probe/slow", {}, keyed("slow"));
    expect(meanwhile.status).toBe(409);
    expectFail(meanwhile.json, "IDEMPOTENCY_KEY_IN_FLIGHT");

    release?.();
    expect((await first).status).toBe(201);
    const after = await POST(app, "/api/v1/probe/slow", {}, keyed("slow"));
    expect(after.raw.headers.get("idempotent-replayed")).toBe("true");
    expect(worked).toBe(1);
  });

  it("does the work once for requests with one key sent at once", async () => {
    // On a real server they race for the reservation; the rest are in
    // flight or replayed, never a second run.
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => POST(app, "/api/v1/probe/create", { a: 1 }, keyed("race"))),
    );
    expect(worked).toBe(1);
    for (const { status } of answers) expect([201, 409]).toContain(status);
  });

  it("keeps the key of a fault that may follow an effect, and replays the fault", async () => {
    const first = await POST(app, "/api/v1/probe/fault", {}, keyed("fault"));
    expect(first.status).toBe(500);
    const again = await POST(app, "/api/v1/probe/fault", {}, keyed("fault"));
    expect(again.status).toBe(500);
    expect(again.raw.headers.get("content-type")).toBe("application/problem+json");
    expect(again.raw.headers.get("idempotent-replayed")).toBe("true");
    expectError(again.json, "INTERNAL_ERROR");
    expect(worked).toBe(1);
  });

  it("never keeps nor replays a field the contract shows once", async () => {
    const first = await POST(app, "/api/v1/probe/secret", {}, keyed("secret"));
    expect(first.json).toMatchObject({
      data: { secret: "s3cr3t", links: [{ token: "t0k3n", label: "a" }] },
    });

    const [row] = await db.select().from(idempotencyKey);
    expect(JSON.stringify(row?.response)).not.toContain("s3cr3t");
    expect(JSON.stringify(row?.response)).not.toContain("t0k3n");

    const again = await POST(app, "/api/v1/probe/secret", {}, keyed("secret"));
    expect(again.raw.headers.get("idempotent-replayed")).toBe("true");
    expect(again.json).toMatchObject({
      data: { id: "k", secret: null, links: [{ token: null, label: "a" }] },
    });
    expect(worked).toBe(1);
  });

  it("keeps a recorded answer for LIMITS.idempotencyRetentionHours, the bound a client's replay reads", async () => {
    await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("kept"));
    const [kept] = await db
      .select({
        hours: sql<number>`round(extract(epoch from ${idempotencyKey.expiresAt} - now()) / 3600)`,
      })
      .from(idempotencyKey);
    expect(Number(kept?.hours)).toBe(LIMITS.idempotencyRetentionHours);
  });

  it("starts anew once the key's retention ended", async () => {
    await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("old"));
    await db.update(idempotencyKey).set({ expiresAt: sql`now() - interval '1 second'` });
    const later = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("old"));
    expect(later.raw.headers.get("idempotent-replayed")).toBeNull();
    expect(worked).toBe(2);
  });

  it("commits the work with its answer: an answer not recorded leaves neither the work nor the key", async () => {
    const before = await users();
    await refuseAnswers(true);
    try {
      const failed = await POST(app, "/api/v1/probe/write", {}, keyed("atomic"));
      expect(failed.status).toBe(500);
    } finally {
      await refuseAnswers(false);
    }
    expect(await users()).toBe(before);
    expect(await db.select().from(idempotencyKey)).toHaveLength(0);

    const retried = await POST(app, "/api/v1/probe/write", {}, keyed("atomic"));
    expect(retried.status).toBe(201);
    const again = await POST(app, "/api/v1/probe/write", {}, keyed("atomic"));
    expect(again.raw.headers.get("idempotent-replayed")).toBe("true");
    expect(await users()).toBe(before + 1);
  });

  it("rolls back the work of a request that failed, and replays its fault", async () => {
    const before = await users();
    expect((await POST(app, "/api/v1/probe/write-fault", {}, keyed("undone"))).status).toBe(500);
    expect(await users()).toBe(before);
    const again = await POST(app, "/api/v1/probe/write-fault", {}, keyed("undone"));
    expect(again.raw.headers.get("idempotent-replayed")).toBe("true");
    expect(worked).toBe(1);
  });

  it("frees the key when the database aborts the work's transaction, so the retry does the work", async () => {
    const before = await users();
    aborts = 1;
    const first = await POST(app, "/api/v1/probe/aborted", {}, keyed("aborted"));
    expect(first.status).toBeGreaterThanOrEqual(500);
    expect(await users()).toBe(before);
    expect(await db.select().from(idempotencyKey)).toHaveLength(0);

    const retried = await POST(app, "/api/v1/probe/aborted", {}, keyed("aborted"));
    expect(retried.status).toBe(201);
    expect(retried.raw.headers.get("idempotent-replayed")).toBeNull();
    expect(await users()).toBe(before + 1);
    expect(worked).toBe(1);
  });

  it("answers a request whose step after its commit failed with its committed answer, then replays it", async () => {
    const before = await users();
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const first = await POST(app, "/api/v1/probe/after", {}, keyed("after")).finally(() =>
      quiet.mockRestore(),
    );
    expect(first.status).toBe(201);
    const again = await POST(app, "/api/v1/probe/after", {}, keyed("after"));
    expect(again.status).toBe(201);
    expect(again.raw.headers.get("idempotent-replayed")).toBe("true");
    expect(await users()).toBe(before + 1);
    expect(worked).toBe(1);
  });

  it("does the work again once a reservation nobody answered ended", async () => {
    // A process that died mid-work leaves its key in flight until that time ends.
    const operation = "POST /api/v1/probe/create";
    await db.insert(idempotencyKey).values({
      organizationId,
      userId,
      operation,
      key: "orphan",
      fingerprint: fingerprintOf(operation, { param: {}, query: {}, body: { a: 1 } }),
      status: 102,
      response: {},
      expiresAt: sql`now() + interval '1 minute'`,
    });
    const blocked = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("orphan"));
    expect(blocked.status).toBe(409);

    await db.update(idempotencyKey).set({ expiresAt: sql`now() - interval '1 second'` });
    const retried = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("orphan"));
    expect(retried.status).toBe(201);
    expect(worked).toBe(1);
  });
});

describe("an answer recorded while a repeat takes the key", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    worked = 0;
  });

  it("keeps the answer committed while the repeat waited, and does not do the work again", async () => {
    const { user: owner, org } = await signInMember();
    const operation = "POST /api/v1/probe/create";
    // A reservation past its time in flight, whose request is answering it now.
    await db.insert(idempotencyKey).values({
      organizationId: org.id,
      userId: owner.id,
      operation,
      key: "late",
      fingerprint: fingerprintOf(operation, { param: {}, query: {}, body: { a: 1 } }),
      status: 102,
      response: {},
      expiresAt: sql`now() - interval '1 second'`,
    });

    const answered = await whileLocked(
      (tx) => tx`update idempotency_key
          set status = 201,
              response = ${tx.json({ data: { n: 0 } })},
              expires_at = now() + interval '1 day'
          where key = 'late'`,
      () => POST(app, "/api/v1/probe/create", { a: 1 }, keyed("late")),
      { waiters: 1 },
    );
    expect(answered?.status).toBe(409);
    expectFail(answered?.json, "IDEMPOTENCY_KEY_IN_FLIGHT");
    expect(worked).toBe(0);

    const replay = await POST(app, "/api/v1/probe/create", { a: 1 }, keyed("late"));
    expect(replay.raw.headers.get("idempotent-replayed")).toBe("true");
    expect(replay.json).toMatchObject({ data: { n: 0 } });
  });
});
