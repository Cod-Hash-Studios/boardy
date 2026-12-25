import { type ApiResponse, LIMITS } from "@app/types";
import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import type { BroadcastDTO } from "@app/types/modules/broadcasts/dto";
import { eq } from "drizzle-orm";
import { broadcasts, notifications } from "../../src/db/schema";
import { runDueBroadcasts } from "../../src/modules/broadcasts/service";
import type { ChannelSender } from "../../src/modules/notifications/channel";
import { setTestUser } from "./auth-mock";
import { db } from "./db";
import { createTestSession, insertTestUser, type TestUser } from "./factories";
import { POST, withAuth } from "./request";
import { createTestApp } from "./test-app";

const app = createTestApp();

export type One<T> = ApiResponse<T>;

export async function signedInAdmin(locale = "en"): Promise<TestUser> {
  const admin = await insertTestUser({ role: PLATFORM_ADMIN_ROLE, locale });
  await setTestUser(admin, createTestSession(admin.id));
  return admin;
}

export const device = (person: TestUser, platform: "ios" | "android" | "web") => ({
  userId: person.id,
  installationId: crypto.randomUUID(),
  fid: `fid-${crypto.randomUUID()}`,
  platform,
});

/** For a plan that needs push configured. */
export const pushSender = (): ChannelSender => ({
  deadlineSeconds: 10,
  send: async () => ({ kind: "sent", providerRef: "projects/test/messages/1" }),
});

/** Measured statements per fan-out batch. */
export const BATCH_OWN_STATEMENTS = 8;
export const PER_RECIPIENT_STATEMENTS = 7;

export const words = {
  fr: { title: "Nouveauté", body: "Une nouvelle fonction est là." },
  en: { title: "What's new", body: "A new feature is here." },
};

export const draft = (target: Record<string, unknown> = { kind: "everyone" }, extra = {}) => ({
  copy: words,
  channels: ["in_app", "push", "email"],
  target,
  ...extra,
});

export async function created(body = draft()): Promise<BroadcastDTO> {
  const answer = await POST<One<BroadcastDTO>>(app, "/api/v1/admin/broadcasts", body, withAuth());
  if (answer.status !== 201) throw new Error(`a draft is written: ${answer.status}`);
  return answer.json.data;
}

export const at = (revision: number, headers: Record<string, string> = {}) =>
  withAuth({ headers: { "If-Match": `"${revision}"`, ...headers } });

/** Schedules for now, confirms, then fans out to the end. */
export async function sentNow(
  broadcast: BroadcastDTO,
  batch: number = LIMITS.fanoutBatch,
): Promise<void> {
  const scheduled = await POST(
    app,
    `/api/v1/admin/broadcasts/${broadcast.id}/schedule`,
    // The largest audience count, so it covers whatever this world holds.
    { confirmedAudience: LIMITS.broadcastAudienceScan },
    at(broadcast.revision),
  );
  if (scheduled.status !== 200) throw new Error(`scheduled: ${scheduled.status}`);
  await runDueBroadcasts({ now: new Date(Date.now() + 1000), batch });
}

export const rowsOf = (broadcastId: string) =>
  db.select().from(notifications).where(eq(notifications.broadcastId, broadcastId));

export const recipientsOf = async (broadcastId: string) =>
  (await rowsOf(broadcastId)).map((row) => row.userId).sort();

export const broadcastRow = async (id: string) =>
  (await db.select().from(broadcasts).where(eq(broadcasts.id, id)))[0];
