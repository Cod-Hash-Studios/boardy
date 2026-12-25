import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { AGENT_LINK_LIMITS } from "@app/types/modules/agents/limits";
import { projects } from "../../../../src/db/schema";
import { issueConnectorClient } from "../../../../src/modules/agents";
import { expectFail } from "../../../helpers/assertions";
import { signInMember } from "../../../helpers/auth-mock";
import { beside, type Case } from "../../../helpers/concurrency";
import { db } from "../../../helpers/db";
import { insertTestAgentLink } from "../../../helpers/factories";
import { DELETE, PATCH, POST, withAuth } from "../../../helpers/request";
import { createTestApp } from "../../../helpers/test-app";

/** Every write of `agents` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();
const BACK = "http://localhost:8090/callback";

/** An owner signed in, a project of theirs, and one link of theirs on it. */
async function linked() {
  const { user, org } = await signInMember("owner");
  const [row] = await db
    .insert(projects)
    .values({ organizationId: org.id, name: "Pomelo", logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  if (!row) throw new Error("no project");
  const link = await insertTestAgentLink(user.id, org.id, { projects: [row.id] });
  return { user, org, projectId: row.id, linkId: link.id };
}

export const AGENTS_CASES = {
  "POST /api/v1/agent-links": {
    name: "two links made at once on the last place: one is refused",
    run: async () => {
      const { user, org, projectId } = await linked();
      for (let i = 1; i < AGENT_LINK_LIMITS.perPerson - 1; i += 1)
        await insertTestAgentLink(user.id, org.id, { projects: [projectId] });
      const body = { kind: "folder", name: "Claude", scope: [{ kind: "project", id: projectId }] };
      const send = () =>
        POST(
          app,
          "/api/v1/agent-links",
          body,
          withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
        );
      const answers = await Promise.all([send(), send()]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 403]);
    },
  },
  "POST /api/v1/agent-links/grants": {
    name: "two connectors agreed to at once on the last place: one is refused",
    run: async () => {
      const { user, org, projectId } = await linked();
      for (let i = 1; i < AGENT_LINK_LIMITS.perPerson - 1; i += 1)
        await insertTestAgentLink(user.id, org.id, { projects: [projectId] });
      const body = {
        clientId: issueConnectorClient({ name: "Claude", redirectUris: [BACK] }),
        redirectUri: BACK,
        codeChallenge: "c".repeat(43),
        name: "Claude",
        scope: [{ kind: "project", id: projectId }],
      };
      const send = () =>
        POST(
          app,
          "/api/v1/agent-links/grants",
          body,
          withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
        );
      const answers = await Promise.all([send(), send()]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 403]);
    },
  },
  "PATCH /api/v1/agent-links/{id}": {
    name: "a change beside a change that took the revision first answers 412",
    run: async () => {
      const { linkId } = await linked();
      const answer = await beside(
        (tx) => tx`update agent_link set revision = revision + 1 where id = ${linkId}`,
        () =>
          PATCH(
            app,
            `/api/v1/agent-links/${linkId}`,
            { name: "Autre" },
            withAuth({ headers: { "if-match": '"1"' } }),
          ),
      );
      expect(answer.status).toBe(412);
    },
  },
  "DELETE /api/v1/agent-links/{id}": {
    name: "a withdrawal beside a withdrawal that revoked it first answers 404",
    run: async () => {
      const { linkId } = await linked();
      const answer = await beside(
        (tx) => tx`update agent_link set revoked_at = now() where id = ${linkId}`,
        () =>
          DELETE(
            app,
            `/api/v1/agent-links/${linkId}`,
            withAuth({ headers: { "sec-fetch-site": "same-origin" } }),
          ),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "AGENT_LINK_NOT_FOUND");
    },
  },
} satisfies Record<WriteRouteOf<"agents">, Case>;
