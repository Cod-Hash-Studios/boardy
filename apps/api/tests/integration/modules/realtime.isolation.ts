import type { RealtimeEvent } from "@app/types";
import { withTransaction } from "../../../src/db/tenant";
import { recordAudits } from "../../../src/modules/audit";
import { clearTestUser } from "../../helpers/auth-mock";
import { resetDb } from "../../helpers/db";
import { grantTo, type TestOrganization, type TestUser } from "../../helpers/factories";
import {
  type IsolationSuite,
  type Sender,
  signInSender,
  twoOrganizations,
} from "../../helpers/isolation";
import { announces, openRealtime } from "../../helpers/realtime";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface World {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  /** The rename each send recorded in A while its stream listened. */
  written: string[];
  /** Those of them the sender's stream named: what a stream leaks, or should show. */
  heard: string[];
}

/** A rename of `org` recorded as its service records one; answers the id its entry names. */
async function renamed(org: TestOrganization): Promise<string> {
  const id = crypto.randomUUID();
  await withTransaction((tx) =>
    recordAudits(
      [
        {
          grant: grantTo(org.id),
          action: "organization.updated",
          actor: null,
          targetType: "organization",
          targetId: id,
          metadata: { fields: ["name"] },
        },
      ],
      tx,
    ),
  );
  return id;
}

/** The realtime stream, each organization's member hearing its own changes alone. */
export const realtimeIsolation: IsolationSuite<World> = {
  module: "realtime",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    return { ...(await twoOrganizations()), written: [], heard: [] };
  },
  cases: [
    {
      operation: "POST /api/v1/realtime",
      async send(world, sender: Sender) {
        await signInSender(world, sender);
        const org = sender === "insider" ? world.orgA : world.orgB;
        const s = await openRealtime(app);
        const seen: RealtimeEvent[] = [];
        const ready = await s.next();
        if (ready) seen.push(ready);
        const id = await renamed(world.orgA);
        world.written.push(id);
        // A fence: one connection hears notifications in commit order, so a
        // leaked rename of A would arrive before this one.
        const fence = await renamed(org);
        seen.push(...(await s.until((event) => announces(event, "organization.updated", fence))));
        await s.close();
        if (seen.some((event) => announces(event, "organization.updated", id)))
          world.heard.push(id);
        // A refused stream answers its refusal's body, as any request does.
        return { status: s.status, json: s.status === 200 ? seen : s.refusal };
      },
      state: async (world) => world.heard.length,
      expect: {
        hides: {
          shows: (json, world) =>
            (json as RealtimeEvent[]).some((event) =>
              announces(event, "organization.updated", world.written.at(-1)),
            ),
        },
      },
    },
  ],
};
