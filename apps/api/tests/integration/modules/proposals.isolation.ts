import { proposalLinks, proposals } from "../../../src/db/schema";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import type { TestOrganization, TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { DELETE, GET, POST, PUT, withAuth, withKey } from "../../helpers/request";
import { clientLink, DARK, homeOn, proposed } from "../../helpers/screen-proposals";
import { maquettesOf, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface ProposalsWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  boardId: string;
  proposalId: string;
  screenId: string;
  linkId: string;
}

const ifMatch = () => withAuth({ headers: { "if-match": '"1"', "sec-fetch-site": "same-origin" } });

const state = async () =>
  (
    await db
      .select({ letter: proposals.letter, name: proposals.name, revision: proposals.revision })
      .from(proposals)
  ).sort((a, b) => (a.letter < b.letter ? -1 : 1));

const links = () =>
  db.select({ name: proposalLinks.name, revokedAt: proposalLinks.revokedAt }).from(proposalLinks);

const PLAIN = { name: "Autre", mood: { "--paper": "#fff" } };

/** A's Maquettes app, its home with a proposal a link of Alice's wrote. */
export const proposalsIsolation: IsolationSuite<ProposalsWorld> = {
  module: "proposals",
  async reset() {
    await resetDb();
    clearTestUser();
    startScreensStore();
  },
  async arrange() {
    const world = await twoOrganizations();
    const { boardId, projectId } = await maquettesOf(world.orgA.id);
    const link = await homeOn(app, world.alice.id, world.orgA.id, { boardId, projectId });
    const { id, screenId } = await proposed(app, link, boardId, { screen: "home.html", ...DARK });
    const { linkId } = await clientLink(world.orgA.id, boardId, [screenId ?? ""]);
    return { ...world, boardId, proposalId: id, screenId: screenId ?? "", linkId };
  },
  cases: [
    {
      operation: "GET /api/v1/boards/{id}/proposals",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/proposals`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/proposals",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/proposals`,
          { screen: "home.html", ...PLAIN },
          withKey(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state,
      audits: "proposal.created",
    },
    {
      operation: "GET /api/v1/boards/{id}/mix",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(
          app,
          `/api/v1/boards/${world.boardId}/mix?screen=${world.screenId}&mood=${world.proposalId}`,
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/mixes",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/mixes`,
          {
            screen: world.screenId,
            name: "A",
            mood: world.proposalId,
            revisions: { [world.proposalId]: 1 },
          },
          withKey(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state,
      audits: "proposal.created",
    },
    {
      operation: "GET /api/v1/proposals/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/proposals/${world.proposalId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/proposals/{id}/image",
      async send(world, sender) {
        await signInSender(world, sender);
        const { proposalId, screenId } = world;
        return GET(app, `/api/v1/proposals/${proposalId}/image?screen=${screenId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "NOT_FOUND" } },
    },
    {
      operation: "PUT /api/v1/proposals/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return PUT(app, `/api/v1/proposals/${world.proposalId}`, PLAIN, ifMatch());
      },
      expect: { refuses: { status: 404, code: "NOT_FOUND" } },
      state,
      audits: "proposal.changed",
    },
    {
      operation: "PUT /api/v1/proposals/{id}/decision",
      async send(world, sender) {
        await signInSender(world, sender);
        return PUT(
          app,
          `/api/v1/proposals/${world.proposalId}/decision`,
          { state: "discarded", said: "écarte la A" },
          ifMatch(),
        );
      },
      expect: { refuses: { status: 404, code: "NOT_FOUND" } },
      state,
      audits: "proposal.discarded",
    },
    {
      operation: "GET /api/v1/boards/{id}/decisions",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/decisions`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "DELETE /api/v1/proposals/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/proposals/${world.proposalId}`, ifMatch());
      },
      expect: { refuses: { status: 404, code: "NOT_FOUND" } },
      state,
      audits: "proposal.deleted",
    },
    {
      operation: "GET /api/v1/boards/{id}/proposal-links",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/proposal-links`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/proposal-links",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/proposal-links`,
          { name: "Léa", places: [world.screenId], days: 7 },
          withKey(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: links,
      audits: "proposal.link_created",
    },
    {
      operation: "DELETE /api/v1/proposal-links/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/proposal-links/${world.linkId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "NOT_FOUND" } },
      state: links,
      audits: "proposal.link_revoked",
    },
  ],
};
