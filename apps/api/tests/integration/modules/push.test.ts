import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { type Peer, startPeer } from "@app/testing/peer";
import { LIMITS, type NotificationRegistry } from "@app/types";
import { eq } from "drizzle-orm";
import { exportPKCS8, generateKeyPair, jwtVerify } from "jose";
import { startJobSender, stopJobSender } from "../../../src/db/jobs";
import { devices, notificationDeliveries, notifications } from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import {
  createFcmSender,
  type FcmOutcome,
  type FcmSender,
  type PushMessage,
} from "../../../src/integrations/fcm";
import { migrateJobs } from "../../../src/integrations/pg-boss";
import { deliverNotificationJob, notify } from "../../../src/modules/notifications";
import { defaultSenders, planDeliveries } from "../../../src/modules/notifications/delivery";
import { createPushSender, GENERIC_PUSH } from "../../../src/modules/notifications/push";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { grantTo, insertTestOrganization, insertTestUser } from "../../helpers/factories";
import {
  drainAll,
  makeDue,
  PROBE,
  PROBE_REGISTRY,
  PROBE_TYPE,
  probeParams,
} from "../../helpers/notifications";

/**
 * The FCM door against a fake of Google's two endpoints. The token endpoint
 * checks the JWT against the test's key pair.
 */

const PROJECT = "app-push";
const ACCOUNT = "push@app-push.iam.test";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

let privatePem: string;
let publicKey: CryptoKey;

/** One scripted answer of the send endpoint: a status and FCM's error, or a success. */
type Answer = {
  status: number;
  /** FCM's `ErrorCode`, in an `FcmError` detail. */
  errorCode?: string;
  /** The error's bare `status`, Google's own, when no `FcmError` detail comes. */
  grpc?: string;
  headers?: Record<string, string>;
};

interface FakeFcm {
  peer: Peer;
  tokenRequests: number;
  /** Each send's bearer token and message, in arrival order. */
  sends: { bearer: string; message: Record<string, unknown> }[];
  /** What the next sends answer, first first; a success once empty. */
  answers: Answer[];
  /** The token endpoint's status: 200, or a refusal. */
  tokenStatus: number;
  /** Each token's `iat`, as the JWT the endpoint checked holds it. */
  issuedAt: number[];
  /** What happens elsewhere while a send waits on its answer. */
  meanwhile: (() => Promise<unknown>) | null;
}

function fakeFcm(): FakeFcm {
  const fake: FakeFcm = {
    peer: null as unknown as Peer,
    tokenRequests: 0,
    sends: [],
    answers: [],
    tokenStatus: 200,
    issuedAt: [],
    meanwhile: null,
  };
  fake.peer = startPeer(async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/token") {
      fake.tokenRequests += 1;
      const form = new URLSearchParams(await request.text());
      expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
      const { payload } = await jwtVerify(form.get("assertion") ?? "", publicKey, {
        algorithms: ["RS256"],
        issuer: ACCOUNT,
        subject: ACCOUNT,
        audience: `${fake.peer.origin}/token`,
      });
      expect(payload.scope).toBe(SCOPE);
      expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(3600);
      fake.issuedAt.push(payload.iat ?? 0);
      if (fake.tokenStatus !== 200)
        return Response.json({ error: "invalid_grant" }, { status: fake.tokenStatus });
      return Response.json({
        access_token: `token-${fake.tokenRequests}`,
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (url.pathname === `/v1/projects/${PROJECT}/messages:send`) {
      const body = (await request.json()) as { message: Record<string, unknown> };
      fake.sends.push({
        bearer: request.headers.get("authorization") ?? "",
        message: body.message,
      });
      await fake.meanwhile?.();
      const answer = fake.answers.shift();
      if (!answer || answer.status === 200)
        return Response.json({ name: `projects/${PROJECT}/messages/${fake.sends.length}` });
      return Response.json(
        {
          error: {
            code: answer.status,
            status: answer.grpc ?? answer.errorCode,
            details: answer.errorCode
              ? [
                  {
                    "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                    errorCode: answer.errorCode,
                  },
                ]
              : [],
          },
        },
        { status: answer.status, headers: answer.headers },
      );
    }
    return new Response("not found", { status: 404 });
  });
  return fake;
}

let fake: FakeFcm;

/** The first message the fake took. */
function firstMessage(): Record<string, unknown> {
  const first = fake.sends[0];
  if (!first) throw new Error("no message was sent");
  return first.message;
}
let clock = Date.now();

function sender(): FcmSender {
  return createFcmSender({
    projectId: PROJECT,
    clientEmail: ACCOUNT,
    privateKey: privatePem,
    baseUrl: fake.peer.origin,
    tokenUrl: `${fake.peer.origin}/token`,
    now: () => clock,
  });
}

const MESSAGE: PushMessage = {
  fid: "fid-1",
  title: "Title",
  body: "Body",
  data: { notificationId: "n-1", link: "/account" },
  collapseKey: "n-1",
  androidChannel: "activity",
  badge: 1,
};

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  privatePem = await exportPKCS8(pair.privateKey);
  publicKey = pair.publicKey;
  await migrateJobs(jobsConnection(), [deliverNotificationJob.name]);
  await startJobSender();
});
afterAll(stopJobSender);

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  clock = Date.now();
  fake = fakeFcm();
});
afterEach(() => fake.peer.stop());

describe("the FCM door", () => {
  it("asks one token for twenty sends at once, its iat a minute back", async () => {
    const fcm = sender();
    const outcomes = await Promise.all(Array.from({ length: 20 }, () => fcm.send(MESSAGE)));
    expect(outcomes.every((outcome) => outcome.kind === "sent")).toBe(true);
    expect(fake.tokenRequests).toBe(1);
    expect(fake.sends).toHaveLength(20);
    expect(new Set(fake.sends.map((send) => send.bearer))).toEqual(new Set(["Bearer token-1"]));
    expect(fake.issuedAt).toEqual([Math.floor(clock / 1000) - 60]);
  });

  it("reuses its token, and fetches another five minutes before it expires", async () => {
    const fcm = sender();
    await fcm.send(MESSAGE);
    clock += 54 * 60_000;
    await fcm.send(MESSAGE);
    expect(fake.tokenRequests).toBe(1);
    clock += 2 * 60_000;
    await fcm.send(MESSAGE);
    expect(fake.tokenRequests).toBe(2);
    expect(fake.sends.map((send) => send.bearer)).toEqual([
      "Bearer token-1",
      "Bearer token-1",
      "Bearer token-2",
    ]);
  });

  it("fetches a new token once on a 401, and sends again", async () => {
    fake.answers.push({ status: 401, errorCode: "UNAUTHENTICATED" });
    const outcome = await sender().send(MESSAGE);
    expect(outcome.kind).toBe("sent");
    expect(fake.tokenRequests).toBe(2);
    expect(fake.sends.map((send) => send.bearer)).toEqual(["Bearer token-1", "Bearer token-2"]);
  });

  it("maps each of FCM's error codes to what the drain does", async () => {
    const cases: [Answer, FcmOutcome["kind"]][] = [
      [{ status: 404, errorCode: "UNREGISTERED" }, "dead"],
      [{ status: 403, errorCode: "SENDER_ID_MISMATCH" }, "dead"],
      [{ status: 400, errorCode: "INVALID_ARGUMENT" }, "failed"],
      [{ status: 429, errorCode: "QUOTA_EXCEEDED", headers: { "retry-after": "30" } }, "transient"],
      [{ status: 503, errorCode: "UNAVAILABLE" }, "transient"],
      [{ status: 500, errorCode: "INTERNAL" }, "transient"],
      [{ status: 401, errorCode: "THIRD_PARTY_AUTH_ERROR" }, "credentials"],
      [{ status: 403, errorCode: "THIRD_PARTY_PERMISSION_DENIED" }, "credentials"],
      // A service account without the messaging role, and a wrong project id.
      [{ status: 403, grpc: "PERMISSION_DENIED" }, "credentials"],
      [{ status: 404, grpc: "NOT_FOUND" }, "credentials"],
    ];
    const fcm = sender();
    for (const [answer, kind] of cases) {
      fake.answers.push(answer, answer);
      const outcome = await fcm.send(MESSAGE);
      fake.answers.length = 0;
      const code = answer.errorCode ?? answer.grpc;
      expect({ code, kind: outcome.kind }).toEqual({ code, kind });
      if (answer.errorCode === "QUOTA_EXCEEDED")
        expect(outcome).toMatchObject({ retryAfterMs: 30_000 });
    }
  });

  it("answers transient when Google does not answer, or its token endpoint is down", async () => {
    fake.tokenStatus = 503;
    expect((await sender().send(MESSAGE)).kind).toBe("transient");
    fake.tokenStatus = 400;
    expect(await sender().send(MESSAGE)).toEqual({ kind: "credentials", code: "TOKEN_REFUSED" });
    await fake.peer.stop();
    expect((await sender().send(MESSAGE)).kind).toBe("transient");
  });

  it("sends nothing inside a transaction", async () => {
    const fcm = sender();
    const refused = await withTransaction(() => fcm.send(MESSAGE)).then(
      () => "sent",
      (error: Error) => error.message,
    );
    expect(refused).toMatch(/transaction/);
    expect(fake.tokenRequests).toBe(0);
    expect(fake.sends).toEqual([]);
  });
});

describe("the push sender, through the drain", () => {
  async function pushed(registry: NotificationRegistry = PROBE_REGISTRY, deviceCount = 1) {
    const person = await insertTestUser();
    const org = await insertTestOrganization(person.id);
    const rows = await db
      .insert(devices)
      .values(
        Array.from({ length: deviceCount }, (_, index) => ({
          userId: person.id,
          installationId: crypto.randomUUID(),
          fid: `fid-${index + 1}`,
          platform: index === 0 ? ("android" as const) : ("ios" as const),
        })),
      )
      .returning({ id: devices.id });
    const [id] = await withTransaction((tx) =>
      notify(
        PROBE_TYPE,
        { to: person.id, grant: grantTo(org.id), params: probeParams("Plan") },
        tx,
        registry,
      ),
    );
    if (!id) throw new Error("notify() wrote a row");
    const senders = { push: createPushSender(sender(), registry) };
    await planDeliveries(id, new Date(), senders, registry);
    return { id, person, org, senders, deviceIds: rows.map((row) => row.id) };
  }

  const pushRows = (notificationId: string) =>
    db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, notificationId))
      .then((rows) => rows.filter((row) => row.channel === "push"));

  it("sends a device its message: the words, the collapse keys, the channel, the badge, and nothing else of the person", async () => {
    const { id, org, senders } = await pushed();
    await drainAll({ senders, registry: PROBE_REGISTRY });
    expect(fake.sends).toHaveLength(1);
    expect(firstMessage()).toEqual({
      fid: "fid-1",
      notification: { title: "Probe happened (fr)", body: "Plan happened (fr)." },
      data: { notificationId: id, link: "/account", organizationId: org.id },
      android: {
        collapse_key: id,
        notification: { channel_id: "activity", tag: id, notification_count: 1 },
      },
      apns: {
        headers: { "apns-collapse-id": id },
        payload: { aps: { badge: 1, "mutable-content": 1 } },
      },
      webpush: { notification: { tag: id } },
    });
    expect(await pushRows(id)).toEqual([
      expect.objectContaining({
        status: "sent",
        providerRef: `projects/${PROJECT}/messages/1`,
        platform: "android",
      }),
    ]);
  });

  it("counts its badge as the inbox's summary does, a row it hides left out", async () => {
    const { person, senders } = await pushed();
    // A row whose stored parameters its type now refuses: hidden by the inbox.
    await db
      .insert(notifications)
      .values({ userId: person.id, type: PROBE_TYPE, params: { subjectId: 7 }, inInbox: true });
    await drainAll({ senders, registry: PROBE_REGISTRY });
    const android = (
      firstMessage() as { android: { notification: { notification_count: number } } }
    ).android;
    expect(android.notification.notification_count).toBe(1);
  });

  it("shows a private type's push as the generic line, its words passing neither Google nor Apple", async () => {
    const registry = { [PROBE_TYPE]: { ...PROBE, privatePush: true } };
    await pushed(registry);
    await drainAll({ senders: { push: createPushSender(sender(), registry) }, registry });
    const message = firstMessage() as { notification: unknown; data: object };
    expect(message.notification).toEqual(GENERIC_PUSH.fr);
    expect(JSON.stringify(message)).not.toContain("Plan");
  });

  it("cuts a body past LIMITS.pushBodyChars", async () => {
    const long = "x".repeat(LIMITS.notificationTextParam);
    const registry = {
      [PROBE_TYPE]: {
        ...PROBE,
        copy: {
          ...PROBE.copy,
          fr: { ...PROBE.copy.fr, body: () => long.repeat(10) },
        },
      },
    } as NotificationRegistry;
    await pushed(registry);
    await drainAll({ senders: { push: createPushSender(sender(), registry) }, registry });
    const body = (firstMessage() as { notification: { body: string } }).notification.body;
    expect(body.length).toBe(LIMITS.pushBodyChars);
  });

  it("keeps one collapse key across a resend", async () => {
    fake.answers.push({ status: 503, errorCode: "UNAVAILABLE" });
    const { id, senders } = await pushed();
    await drainAll({ senders, registry: PROBE_REGISTRY });
    await makeDue();
    await drainAll({ senders, registry: PROBE_REGISTRY });
    expect(fake.sends).toHaveLength(2);
    const keys = fake.sends.map(({ message }) => {
      const m = message as {
        android: { collapse_key: string; notification: { tag: string } };
        apns: { headers: Record<string, string> };
        webpush: { notification: { tag: string } };
      };
      return [
        m.android.collapse_key,
        m.android.notification.tag,
        m.apns.headers["apns-collapse-id"],
        m.webpush.notification.tag,
      ];
    });
    expect(keys).toEqual([
      [id, id, id, id],
      [id, id, id, id],
    ]);
  });

  it("deletes a device FCM answers dead, and keeps one whose message it refused", async () => {
    fake.answers.push({ status: 404, errorCode: "UNREGISTERED" });
    fake.answers.push({ status: 400, errorCode: "INVALID_ARGUMENT" });
    const { id, senders, deviceIds } = await pushed(PROBE_REGISTRY, 2);
    await drainAll({ senders, registry: PROBE_REGISTRY });
    const left = await db.select({ id: devices.id }).from(devices);
    expect(left).toHaveLength(1);
    expect(deviceIds).toContain(left[0]?.id ?? "");
    expect((await pushRows(id)).map((row) => row.reason).sort()).toEqual([
      "INVALID_ARGUMENT",
      "UNREGISTERED",
    ]);
    expect(new Set((await pushRows(id)).map((row) => row.status))).toEqual(new Set(["failed"]));
  });

  it("keeps a device re-uploaded with a fresh address while FCM answered its old one dead", async () => {
    fake.answers.push({ status: 404, errorCode: "UNREGISTERED" });
    const { senders, deviceIds } = await pushed();
    fake.meanwhile = () => db.update(devices).set({ fid: "fid-fresh" });
    await drainAll({ senders, registry: PROBE_REGISTRY });
    expect(await db.select({ id: devices.id, fid: devices.fid }).from(devices)).toEqual([
      { id: deviceIds[0] ?? "", fid: "fid-fresh" },
    ]);
  });

  it("reports refused credentials once a drain, however many sends met them", async () => {
    const lines: string[] = [];
    const report = spyOn(console, "error").mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    // Each send meets it twice: its own, and its one more try with a fresh token.
    fake.answers.push(
      ...Array.from({ length: 4 }, () => ({ status: 401, errorCode: "THIRD_PARTY_AUTH_ERROR" })),
    );
    const { senders } = await pushed(PROBE_REGISTRY, 2);
    await drainAll({ senders, registry: PROBE_REGISTRY });
    report.mockRestore();
    expect(lines.filter((line) => line.includes("credentials"))).toHaveLength(1);
  });

  it("is off without its keys: no request, the push skipped unconfigured", async () => {
    expect(defaultSenders(null, false)).toEqual({});
    const person = await insertTestUser();
    const org = await insertTestOrganization(person.id);
    await db.insert(devices).values({
      userId: person.id,
      installationId: crypto.randomUUID(),
      fid: "f",
      platform: "web",
    });
    const [id] = await withTransaction((tx) =>
      notify(
        PROBE_TYPE,
        { to: person.id, grant: grantTo(org.id), params: probeParams() },
        tx,
        PROBE_REGISTRY,
      ),
    );
    await planDeliveries(id ?? "", new Date(), defaultSenders(null, false), PROBE_REGISTRY);
    expect((await pushRows(id ?? "")).map((row) => row.reason)).toEqual(["unconfigured"]);
    expect(fake.sends).toEqual([]);
  });
});
