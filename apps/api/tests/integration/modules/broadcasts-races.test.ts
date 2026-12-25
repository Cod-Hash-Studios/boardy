import { beforeEach, describe, expect, it } from "bun:test";
import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import { eq } from "drizzle-orm";
import { broadcasts, notifications } from "../../../src/db/schema";
import { fanOutBatch } from "../../../src/modules/broadcasts/service";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb, whileLocked } from "../../helpers/db";
import { insertTestUser, type TestUser } from "../../helpers/factories";

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

const words = { fr: { title: "Nouveauté", body: "Une nouvelle fonction est là." } };

const recipientsOf = async (broadcastId: string) =>
  (await db.select().from(notifications).where(eq(notifications.broadcastId, broadcastId)))
    .map((row) => row.userId)
    .sort();

const rowsOf = (broadcastId: string) =>
  db.select().from(notifications).where(eq(notifications.broadcastId, broadcastId));

const broadcastRow = async (id: string) =>
  (await db.select().from(broadcasts).where(eq(broadcasts.id, id)))[0];

describe("a fan-out batch beside another writer", () => {
  /** A broadcast to everyone, due, from `admin`, who is one of its recipients. */
  async function dueToEveryone(admin: TestUser) {
    const [row] = await db
      .insert(broadcasts)
      .values({
        status: "sending",
        sendAt: new Date(),
        copy: words,
        channels: ["in_app"],
        targetKind: "everyone",
        targetPlatforms: [],
        targetLocales: [],
        createdBy: admin.id,
      })
      .returning();
    if (!row) throw new Error("a broadcast is written");
    return row;
  }

  it("waits for an account's deletion, which nulls the broadcast's author, and never deadlocks", async () => {
    const admin = await insertTestUser({ role: PLATFORM_ADMIN_ROLE });
    const other = await insertTestUser();
    const broadcast = await dueToEveryone(admin);
    // The deletion locks the account, then the broadcast via `SET NULL`. The
    // batch locks accounts first, so it waits behind both.
    const more = await whileLocked(
      (tx) => tx`delete from "user" where id = ${admin.id}`,
      () => fanOutBatch(broadcast.id, new Date()),
      { waiters: 1 },
    );
    expect(more).toBe(false);
    expect(await recipientsOf(broadcast.id)).toEqual([other.id]);
    expect(await broadcastRow(broadcast.id)).toMatchObject({ createdBy: null, status: "sent" });
  });

  it("lets a recipient sign in during a batch, neither waiting for the other", async () => {
    const admin = await insertTestUser({ role: PLATFORM_ADMIN_ROLE });
    const recipient = await insertTestUser();
    const broadcast = await dueToEveryone(admin);
    // A sign-in writes a session naming the account, uncommitted while the batch runs.
    const more = await whileLocked(
      (tx) =>
        tx`insert into "session" (token, user_id, expires_at) values (${`tok-${recipient.id}`}, ${recipient.id}, now() + interval '1 day')`,
      () => fanOutBatch(broadcast.id, new Date()),
      { waiters: 0 },
    );
    expect(more).toBe(false);
    expect(await recipientsOf(broadcast.id)).toEqual([admin.id, recipient.id].sort());
  });

  it("stops at a cancel committed while it waited on the broadcast's row", async () => {
    const admin = await insertTestUser({ role: PLATFORM_ADMIN_ROLE });
    const broadcast = await dueToEveryone(admin);
    const more = await whileLocked(
      (tx) =>
        tx`update broadcasts set status = 'cancelled', cancel_reason = 'admin', cancelled_at = now() where id = ${broadcast.id}`,
      () => fanOutBatch(broadcast.id, new Date()),
      { waiters: 1 },
    );
    expect(more).toBe(false);
    expect(await rowsOf(broadcast.id)).toEqual([]);
  });
});
