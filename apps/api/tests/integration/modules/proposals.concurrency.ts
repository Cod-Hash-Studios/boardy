import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { proposalLinks, proposalOpinions, proposals } from "../../../src/db/schema";
import { expectFail } from "../../helpers/assertions";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { DELETE, keyed, POST, PUT, withAuth, withKey, withRevision } from "../../helpers/request";
import {
  clientLink,
  DARK,
  proposed,
  sendOpinion,
  signedInHome,
  versionSeen,
} from "../../helpers/screen-proposals";
import { startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `proposals` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

const PLAIN = { name: "Autre", mood: { "--paper": "#fff" } };
const OTHER = "0".repeat(64);

async function home() {
  startScreensStore();
  const { org, boardId, link } = await signedInHome(app);
  return { orgId: org.id, boardId, link };
}

export const PROPOSALS_CASES = {
  "POST /api/v1/boards/{id}/proposals": {
    name: "a proposal beside another's write of its screen is refused, 412, and nothing is kept",
    run: async () => {
      const { boardId, link } = await home();
      const answer = await beside(
        (tx) => tx`update screen set file_sha256 = ${OTHER} where path = 'home.html'`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/proposals`,
            { screen: "home.html", ...DARK },
            keyed(link),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(await db.$count(proposals)).toBe(0);
    },
  },
  "POST /api/v1/boards/{id}/mixes": {
    name: "a mix beside another's change of what it takes from is refused, 412, and nothing is written",
    run: async () => {
      const { boardId, link } = await home();
      const made = await proposed(app, link, boardId);
      const answer = await beside(
        (tx) => tx`update proposal set revision = 2 where id = ${made.id}`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/mixes`,
            {
              screen: made.screenId,
              name: "A",
              mood: made.id,
              revisions: { [made.id]: made.revision },
            },
            withKey(),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(await db.$count(proposals)).toBe(1);
    },
  },
  "PUT /api/v1/proposals/{id}": {
    name: "a proposal written beside another's change of it is refused, 412, that change kept",
    run: async () => {
      const { boardId, link } = await home();
      const { id } = await proposed(app, link, boardId);
      const answer = await beside(
        (tx) => tx`update proposal set name = 'Le leur', revision = 2 where id = ${id}`,
        () => PUT(app, `/api/v1/proposals/${id}`, PLAIN, withRevision(1)),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect((await db.select({ name: proposals.name }).from(proposals))[0]?.name).toBe("Le leur");
    },
  },
  "PUT /api/v1/proposals/{id}/decision": {
    name: "a proposal kept beside another's write of its screen is refused, 412, and stays open",
    run: async () => {
      const { boardId, link } = await home();
      const { id } = await proposed(app, link, boardId);
      const answer = await beside(
        (tx) => tx`update screen set file_sha256 = ${OTHER} where path = 'home.html'`,
        () => PUT(app, `/api/v1/proposals/${id}/decision`, { state: "kept" }, withRevision(1)),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect((await db.select({ state: proposals.state }).from(proposals))[0]?.state).toBe("open");
    },
  },
  "DELETE /api/v1/proposals/{id}": {
    name: "a proposal deleted beside its change is refused, 412, and stays",
    run: async () => {
      const { boardId, link } = await home();
      const { id } = await proposed(app, link, boardId);
      const answer = await beside(
        (tx) => tx`update proposal set revision = 2 where id = ${id}`,
        () => DELETE(app, `/api/v1/proposals/${id}`, withRevision(1)),
      );
      expect(answer.status).toBe(412);
      expect(await db.$count(proposals)).toBe(1);
    },
  },
  "POST /api/v1/boards/{id}/proposal-links": {
    name: "a client's link made beside its board's archiving is refused, and none is kept",
    run: async () => {
      const { boardId, link } = await home();
      const { screenId } = await proposed(app, link, boardId);
      const answer = await beside(
        (tx) => tx`update board set archived_at = now() where id = ${boardId}`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/proposal-links`,
            { name: "Léa", places: [screenId], days: 7 },
            withKey(),
          ),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "BOARD_NOT_FOUND");
      expect(await db.$count(proposalLinks)).toBe(0);
    },
  },
  "DELETE /api/v1/proposal-links/{id}": {
    name: "a client's link taken back beside another's taking it back answers that it is gone",
    run: async () => {
      const { orgId, boardId } = await home();
      const { linkId } = await clientLink(orgId, boardId, []);
      const answer = await beside(
        (tx) => tx`update proposal_link set revoked_at = now() where id = ${linkId}`,
        () => DELETE(app, `/api/v1/proposal-links/${linkId}`, withAuth()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "NOT_FOUND");
    },
  },
  "POST /api/v1/public/proposals/opinions": {
    name: "an opinion beside the proposal's rewriting is refused, 409, and nothing is said of what it became",
    run: async () => {
      const { orgId, boardId, link } = await home();
      const { id, screenId } = await proposed(app, link, boardId);
      const { token } = await clientLink(orgId, boardId, [screenId ?? ""]);
      const version = await versionSeen(app, token, id);
      const answer = await beside(
        (tx) => tx`update proposal set writing = 2 where id = ${id}`,
        () => sendOpinion(app, { token, proposal: id, version }),
      );
      expect(answer.status).toBe(409);
      expectFail(answer.json, "CONFLICT");
      expect(await db.$count(proposalOpinions)).toBe(0);
    },
  },
} satisfies Record<WriteRouteOf<"proposals">, Case>;
