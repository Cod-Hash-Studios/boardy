import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { resetDb } from "../../../helpers/db";
import { platformEventsDuring } from "../../../helpers/logs";
import { RealAuthClient } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

const app = createTestApp();

async function signedIn(email: string) {
  const client = new RealAuthClient(app);
  expect((await client.signIn(email)).status).toBe(200);
  const me = await client.call<ApiResponse<UserProfileDTO>>("/api/v1/me");
  return { client, id: me.json.data.id };
}

describe("platform events", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("records a suspension, its end and a removal", async () => {
    const person = await signedIn("person@example.test");
    const operator = await signedIn("operator@example.test");
    const call = (path: string) =>
      operator.client.call(`/api/auth/admin/${path}`, { userId: person.id });

    const banned = await platformEventsDuring(async () => {
      expect((await call("ban-user")).status).toBe(200);
      expect((await call("unban-user")).status).toBe(200);
    });
    expect(banned.map((event) => [event.event, event.actorId, event.targetId])).toEqual([
      ["platform.user_banned", operator.id, person.id],
      ["platform.user_unbanned", operator.id, person.id],
    ]);

    const removed = await platformEventsDuring(async () => {
      expect((await call("remove-user")).status).toBe(200);
    });
    expect(removed).toEqual([
      // A sign-up gives no organization (decision 0027): none goes with the account.
      expect.objectContaining({
        event: "platform.user_removed",
        actorId: operator.id,
        targetId: person.id,
      }),
    ]);
  });

  it("records a role set, whichever role it sets", async () => {
    const person = await signedIn("person@example.test");
    const operator = await signedIn("operator@example.test");

    const events = await platformEventsDuring(async () => {
      await operator.client.call("/api/auth/admin/set-role", { userId: person.id, role: "user" });
    });
    expect(events).toEqual([
      expect.objectContaining({
        event: "platform.role_set",
        actorId: operator.id,
        targetId: person.id,
        role: "user",
      }),
    ]);
  });

  it("records who stopped impersonating whom", async () => {
    // The session is gone by the time the event is written, so it cannot be read from.
    const person = await signedIn("person@example.test");
    const operator = await signedIn("operator@example.test");
    await operator.client.call("/api/auth/admin/impersonate-user", { userId: person.id });

    const events = await platformEventsDuring(async () => {
      const stopped = await operator.client.call("/api/auth/admin/stop-impersonating", {});
      expect(stopped.status).toBe(200);
    });
    expect(events).toEqual([
      expect.objectContaining({
        event: "platform.impersonation_stopped",
        actorId: operator.id,
        targetId: person.id,
      }),
    ]);
    // Who acted is named by id: the operator's name and address stay out of the log.
    expect(events[0]).not.toHaveProperty("actorLabel");
    expect(JSON.stringify(events)).not.toContain("operator@example.test");
  });
});
