import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { type Peer, startPeer } from "@app/testing/peer";
import { withScope } from "@sentry/bun";
import { eq } from "drizzle-orm";
import { user } from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { trackerClient } from "../../../src/integrations/sentry";
import { auth } from "../../../src/modules/auth";
import { defineRoute } from "../../../src/modules/idempotency";
import { clearTestUser, inSessionOrganization, setTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  createTestSession,
  insertTestOrganization,
  insertTestUser,
  type TestUser,
} from "../../helpers/factories";
import { POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/**
 * An idempotent route's fault is reported inside its open transaction. The send
 * is buffered and not awaited, so it still leaves, and the write still rolls back.
 * The route belongs to no module, so removing the example keeps this test.
 */
const app = createTestApp();
let author: TestUser;

app.post(
  "/api/v1/probe/faulty",
  auth,
  inSessionOrganization,
  defineRoute({ idempotencyKey: "optional" }),
  async () => {
    await withTransaction((tx) =>
      tx.update(user).set({ name: "renamed by the fault" }).where(eq(user.id, author.id)),
    );
    throw new Error("failed after its write");
  },
);

let peer: Peer | null = null;
afterEach(async () => {
  await peer?.stop();
  peer = null;
});

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  author = await insertTestUser();
  const organization = await insertTestOrganization(author.id);
  await setTestUser(
    author,
    createTestSession(author.id, { activeOrganizationId: organization.id }),
  );
});

describe("a fault reported inside a transaction", () => {
  it("reaches the tracker, its transaction rolled back", async () => {
    const events: string[] = [];
    peer = startPeer(async (request) => {
      const raw = await request.text();
      const [, header = "{}"] = raw.split("\n");
      if ((JSON.parse(header) as { type?: string }).type === "event") events.push(raw);
      return Response.json({ id: "0" });
    });
    const client = trackerClient({
      dsn: `${peer.origin.replace("http://", "http://publickey@")}/42`,
      environment: "test",
      sampleRate: 1,
    });

    const answer = await withScope(async (scope) => {
      scope.setClient(client);
      return POST(
        app,
        "/api/v1/probe/faulty",
        {},
        withAuth({ headers: { "Idempotency-Key": "fault-1" } }),
      );
    });
    await client.flush(5_000);

    expect(answer.status).toBe(500);
    const [row] = await db.select({ name: user.name }).from(user).where(eq(user.id, author.id));
    expect(row?.name).toBe(author.name);
    expect(events).toHaveLength(1);
    expect(events[0]).toContain("failed after its write");
  });
});
