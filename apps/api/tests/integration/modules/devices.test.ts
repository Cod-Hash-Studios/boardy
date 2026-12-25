import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { LIMITS } from "@app/types";
import type { DeviceDTO } from "@app/types/modules/notifications/dto";
import { eq, sql } from "drizzle-orm";
import { devices, notificationDeliveries, notifications, session } from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { migrateJobs } from "../../../src/integrations/pg-boss";
import { setSignInOptions } from "../../../src/modules/auth/sign-in-options";
import { deliverNotificationJob, notify } from "../../../src/modules/notifications";
import type { ChannelSender } from "../../../src/modules/notifications/channel";
import { planDeliveries } from "../../../src/modules/notifications/delivery";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser, useRealAuth } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { createTestSession, insertTestUser, type TestUser } from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { sendsJobs } from "../../helpers/jobs";
import { PROBE_REGISTRY, PROBE_TYPE, probeParams } from "../../helpers/notifications";
import { RealAuthClient, testOtp } from "../../helpers/real-auth";
import { DELETE, POST, PUT, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";
import { devicesIsolation } from "./devices.isolation";

/** The prune of stale devices is `jobs/cleanup.test.ts`'s. */

const app = createTestApp();
const BARE = withAuth({ headers: { "sec-fetch-site": "same-origin" } });

const upload = (fid: string, platform: DeviceDTO["platform"] = "android") => ({
  fid,
  platform,
  appVersion: "1.0.0",
});

const rows = () => db.select().from(devices);

/** A push sender that answers sent: the planner needs one to write a device's row. */
const push: ChannelSender = { deadlineSeconds: 1, send: async () => ({ kind: "sent" }) };

async function pushRowsFor(person: TestUser) {
  const [id] = await withTransaction((tx) =>
    notify(PROBE_TYPE, { to: person.id, params: probeParams() }, tx, PROBE_REGISTRY),
  );
  await planDeliveries(id ?? "", new Date(), { push }, PROBE_REGISTRY);
  return db
    .select({
      status: notificationDeliveries.status,
      reason: notificationDeliveries.reason,
      deviceId: notificationDeliveries.deviceId,
    })
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.notificationId, id ?? ""))
    .then((all) => all.filter((row) => row.deviceId !== null || row.reason === "no_device"));
}

sendsJobs([deliverNotificationJob.name]);

beforeEach(async () => {
  await resetDb();
  await migrateJobs(jobsConnection(), [deliverNotificationJob.name]);
  clearTestUser();
});

describe("PUT and DELETE /api/v1/devices/{installationId}", () => {
  it("upserts a device by its installation, seen at every upload", async () => {
    const person = await insertTestUser();
    const signedIn = createTestSession(person.id);
    await setTestUser(person, signedIn);
    const installation = crypto.randomUUID();
    const first = await PUT<{ data: DeviceDTO }>(
      app,
      `/api/v1/devices/${installation}`,
      upload("fid-1"),
      withAuth(),
    );
    expect(first.status).toBe(200);
    expectSuccess(first.json);
    expect(first.json.data).toMatchObject({
      installationId: installation,
      platform: "android",
      appVersion: "1.0.0",
    });
    await PUT(app, `/api/v1/devices/${installation}`, upload("fid-2"), withAuth());
    expect(await rows()).toEqual([
      expect.objectContaining({
        installationId: installation,
        userId: person.id,
        sessionId: signedIn.id,
        fid: "fid-2",
      }),
    ]);
  });

  it("keeps one row when two starts of the app upload at once", async () => {
    const person = await insertTestUser();
    await setTestUser(person);
    const installation = crypto.randomUUID();
    const answers = await Promise.all(
      [1, 2].map(() => PUT(app, `/api/v1/devices/${installation}`, upload("fid-1"), withAuth())),
    );
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect(await rows()).toHaveLength(1);
  });

  it("moves an address to the person who uploaded it last: one row, the next person's", async () => {
    const first = await insertTestUser();
    const second = await insertTestUser();
    await setTestUser(first);
    await PUT(app, `/api/v1/devices/${crypto.randomUUID()}`, upload("shared-fid"), withAuth());
    await setTestUser(second);
    await PUT(app, `/api/v1/devices/${crypto.randomUUID()}`, upload("shared-fid"), withAuth());
    expect((await rows()).map((row) => row.userId)).toEqual([second.id]);
  });

  it("drops the least recently seen device past LIMITS.devicesPerPerson", async () => {
    const person = await insertTestUser();
    await setTestUser(person);
    const installations = Array.from({ length: LIMITS.devicesPerPerson + 1 }, () =>
      crypto.randomUUID(),
    );
    for (const [index, installation] of installations.entries()) {
      await PUT(app, `/api/v1/devices/${installation}`, upload(`fid-${index}`), withAuth());
      // Each upload seen a minute after the one before, by the database's clock.
      await db.execute(
        sql`update devices set last_seen_at = now() - make_interval(mins => ${installations.length - index}) where installation_id = ${installation}`,
      );
    }
    const kept = (await rows()).map((row) => row.installationId);
    expect(kept).toHaveLength(LIMITS.devicesPerPerson);
    expect(kept).not.toContain(installations[0]);
  });

  it("deletes the caller's device of an installation alone, and answers 204 for none", async () => {
    const person = await insertTestUser();
    const other = await insertTestUser();
    const installation = crypto.randomUUID();
    await setTestUser(other);
    await PUT(app, `/api/v1/devices/${installation}`, upload("theirs"), withAuth());
    await setTestUser(person);
    await PUT(app, `/api/v1/devices/${installation}`, upload("mine"), withAuth());
    expect((await DELETE(app, `/api/v1/devices/${installation}`, BARE)).status).toBe(204);
    expect((await DELETE(app, `/api/v1/devices/${installation}`, BARE)).status).toBe(204);
    expect((await rows()).map((row) => row.fid)).toEqual(["theirs"]);
  });

  it("refuses an address, a platform or a version out of bounds, on its field", async () => {
    const person = await insertTestUser();
    await setTestUser(person);
    const path = `/api/v1/devices/${crypto.randomUUID()}`;
    for (const body of [
      { ...upload("x".repeat(LIMITS.pushAddressChars + 1)) },
      { ...upload("fid"), platform: "windows" },
      { ...upload("fid"), appVersion: "x".repeat(LIMITS.appVersionChars + 1) },
      { platform: "ios" },
    ]) {
      const refused = await PUT(app, path, body, withAuth());
      expect(refused.status).toBe(400);
      expectFail(refused.json, "VALIDATION_ERROR");
    }
    const notAnId = await PUT(app, "/api/v1/devices/not-an-id", upload("fid"), withAuth());
    expect(notAnId.status).toBe(400);
    expect(await rows()).toEqual([]);
  });

  it("refuses an operator acting as the person, whose pushes would reach the operator", async () => {
    const operator = await insertTestUser({ role: "admin" });
    const person = await insertTestUser();
    await setTestUser(person, createTestSession(person.id, { impersonatedBy: operator.id }));
    const refused = await PUT(
      app,
      `/api/v1/devices/${crypto.randomUUID()}`,
      upload("fid"),
      withAuth(),
    );
    expect(refused.status).toBe(403);
    expectFail(refused.json, "FORBIDDEN");
    expect(await rows()).toEqual([]);
  });
});

describe("POST /api/v1/notifications/{id}/delivered and /opened, by installation", () => {
  async function sentToTwoDevices() {
    const person = await insertTestUser();
    await setTestUser(person);
    const [phone, browser] = [crypto.randomUUID(), crypto.randomUUID()];
    await PUT(app, `/api/v1/devices/${phone}`, upload("fid-phone", "ios"), withAuth());
    await PUT(app, `/api/v1/devices/${browser}`, upload("fid-browser", "web"), withAuth());
    const pushes = await pushRowsFor(person);
    const [id] = (await db.select({ id: notifications.id }).from(notifications)).map(
      (row) => row.id,
    );
    await db
      .update(notificationDeliveries)
      .set({ status: "sent" })
      .where(eq(notificationDeliveries.channel, "push"));
    return { person, id: id ?? "", phone, browser, pushes };
  }

  const statusByPlatform = async () =>
    Object.fromEntries(
      (
        await db
          .select({
            platform: notificationDeliveries.platform,
            status: notificationDeliveries.status,
          })
          .from(notificationDeliveries)
          .where(eq(notificationDeliveries.channel, "push"))
      ).map((row) => [row.platform, row.status]),
    );

  it("marks the push of that device alone delivered, then opened", async () => {
    const { id, phone } = await sentToTwoDevices();
    const delivered = await POST(
      app,
      `/api/v1/notifications/${id}/delivered`,
      { installationId: phone },
      withAuth(),
    );
    expect(delivered.status).toBe(204);
    expect(await statusByPlatform()).toEqual({ ios: "delivered", web: "sent" });
    const opened = await POST(
      app,
      `/api/v1/notifications/${id}/opened`,
      { channel: "push", installationId: phone },
      withAuth(),
    );
    expect(opened.status).toBe(204);
    expect(await statusByPlatform()).toEqual({ ios: "opened", web: "sent" });
  });

  it("answers 404 for another person's notification, and writes nothing", async () => {
    const { id, phone } = await sentToTwoDevices();
    await setTestUser(await insertTestUser());
    const refused = await POST(
      app,
      `/api/v1/notifications/${id}/delivered`,
      { installationId: phone },
      withAuth(),
    );
    expect(refused.status).toBe(404);
    expectFail(refused.json, "NOTIFICATION_NOT_FOUND");
    expect(await statusByPlatform()).toEqual({ ios: "sent", web: "sent" });
  });

  it("writes a push row per device, two devices deleted leaving both rows", async () => {
    const { pushes } = await sentToTwoDevices();
    expect(pushes).toHaveLength(2);
    await db.delete(devices);
    const left = await db
      .select({ deviceId: notificationDeliveries.deviceId })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.channel, "push"));
    expect(left).toHaveLength(2);
    expect(left.every((row) => row.deviceId === null)).toBe(true);
  });
});

describe("what ends a device", () => {
  let restore: () => void = () => {};
  beforeEach(() => {
    useRealAuth();
    restore = setSignInOptions({ anonymous: true });
  });
  afterEach(() => restore());

  async function signedInWithDevice(email: string) {
    const client = new RealAuthClient(app);
    expect((await client.signIn(email)).status).toBe(200);
    const installation = crypto.randomUUID();
    const put = await client.call<{ data: DeviceDTO }>(
      `/api/v1/devices/${installation}`,
      upload(`fid-${installation}`),
      {},
      "PUT",
    );
    expect(put.status).toBe(200);
    const [row] = await db.select().from(devices).where(eq(devices.installationId, installation));
    if (!row) throw new Error("the device was written");
    return { client, device: row };
  }

  const deviceOf = async (id: string) =>
    (await db.select().from(devices).where(eq(devices.id, id)))[0] ?? null;

  it("deletes the device of the session an explicit sign-out ends, and no other", async () => {
    const phone = await signedInWithDevice("claire@example.test");
    const laptop = await signedInWithDevice("claire@example.test");
    expect((await phone.client.call("/api/auth/sign-out", {})).status).toBe(200);
    expect(await deviceOf(phone.device.id)).toBeNull();
    expect(await deviceOf(laptop.device.id)).not.toBeNull();
  });

  it("deletes every device of a person banned", async () => {
    const operator = new RealAuthClient(app);
    // `ADMIN_EMAILS` in `apps/api/.env.test`.
    expect((await operator.signIn("operator@example.test")).status).toBe(200);
    const { device } = await signedInWithDevice("bob@example.test");
    const banned = await operator.call("/api/auth/admin/ban-user", { userId: device.userId });
    expect(banned.status).toBe(200);
    expect(await deviceOf(device.id)).toBeNull();
  });

  it("deletes the devices of a person banned once every session of theirs had expired", async () => {
    const operator = new RealAuthClient(app);
    expect((await operator.signIn("operator@example.test")).status).toBe(200);
    const { device } = await signedInWithDevice("gus@example.test");
    // Expired and deleted by the cleanup, which lets go of the device alone.
    await db.delete(session).where(eq(session.userId, device.userId));
    expect(await deviceOf(device.id)).toMatchObject({ sessionId: null });
    const banned = await operator.call("/api/auth/admin/ban-user", { userId: device.userId });
    expect(banned.status).toBe(200);
    expect(await deviceOf(device.id)).toBeNull();
  });

  it("deletes an unproven account's devices once its address is proven by a code", async () => {
    // An account opened through a provider's unverified claim to the address.
    const claimed = await insertTestUser({ email: "alice@example.test", emailVerified: false });
    const [held] = await db
      .insert(session)
      .values({
        userId: claimed.id,
        token: "claimed",
        expiresAt: new Date(Date.now() + 60 * 60_000),
      })
      .returning({ id: session.id });
    await db.insert(devices).values([
      {
        userId: claimed.id,
        installationId: crypto.randomUUID(),
        sessionId: held?.id ?? null,
        fid: "fid-claimed-live",
        platform: "android",
      },
      {
        userId: claimed.id,
        installationId: crypto.randomUUID(),
        fid: "fid-claimed-expired",
        platform: "ios",
      },
    ]);
    const owner = new RealAuthClient(app);
    expect((await owner.signIn("alice@example.test")).status).toBe(200);
    expect(await db.select().from(devices).where(eq(devices.userId, claimed.id))).toEqual([]);
  });

  it("deletes the other sessions' devices once an address change completes, a revocation", async () => {
    const guest = new RealAuthClient(app);
    expect((await guest.call("/api/auth/sign-in/anonymous", {})).status).toBe(200);
    const installation = crypto.randomUUID();
    await guest.call(`/api/v1/devices/${installation}`, upload("fid-here"), {}, "PUT");
    const [here] = await db.select().from(devices);
    if (!here) throw new Error("the device was written");
    // A device of a session that expired, and was let go of.
    await db.insert(devices).values({
      userId: here.userId,
      installationId: crypto.randomUUID(),
      fid: "fid-elsewhere",
      platform: "ios",
    });
    await guest.call("/api/auth/email-otp/request-email-change", { newEmail: "g@example.test" });
    const changed = await guest.call("/api/auth/email-otp/change-email", {
      newEmail: "g@example.test",
      otp: testOtp(),
    });
    expect(changed.status).toBe(200);
    expect((await rows()).map((row) => row.fid)).toEqual(["fid-here"]);
  });

  it("keeps the device of a session that expired, still sent to; a signed-out one is not", async () => {
    const expiring = await signedInWithDevice("dana@example.test");
    await db
      .update(session)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(session.userId, expiring.device.userId));
    expect((await expiring.client.call("/api/v1/me")).status).toBe(401);
    expect(
      await db.select().from(session).where(eq(session.userId, expiring.device.userId)),
    ).toEqual([]);
    expect(await deviceOf(expiring.device.id)).toMatchObject({ sessionId: null });
    const person = { id: expiring.device.userId } as TestUser;
    expect((await pushRowsFor(person)).map((row) => row.status)).toEqual(["pending"]);

    const leaving = await signedInWithDevice("erin@example.test");
    await leaving.client.call("/api/auth/sign-out", {});
    const gone = { id: leaving.device.userId } as TestUser;
    expect((await pushRowsFor(gone)).map((row) => row.reason)).toEqual(["no_device"]);
  });

  it("goes with the account's deletion", async () => {
    const { device } = await signedInWithDevice("fay@example.test");
    await db.execute(sql`delete from "user" where id = ${device.userId}`);
    expect(await deviceOf(device.id)).toBeNull();
  });
});

describeIsolation(devicesIsolation);
