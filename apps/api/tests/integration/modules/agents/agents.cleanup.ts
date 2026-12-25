import { expect } from "bun:test";
import { asc } from "drizzle-orm";
import { agentGrants, agentLinks, projects } from "../../../../src/db/schema";
import type { CleanupShare } from "../../../helpers/cleanup";
import { db } from "../../../helpers/db";
import { addTestMember, insertTestAgentLink, insertTestUser } from "../../../helpers/factories";

/**
 * `agents`' share of the cleanup: a connector's code nobody exchanged in time goes, and the link
 * made for it is withdrawn, nobody holding its token; one still in its minutes stays, with its link.
 */
export const AGENTS_CLEANUP: CleanupShare = {
  async seed(organization) {
    const person = await insertTestUser();
    await addTestMember(organization.id, person.id, "editor");
    const [project] = await db
      .insert(projects)
      .values({ organizationId: organization.id, name: "Pomelo", logoColor: "#ff7a45" })
      .returning({ id: projects.id });
    const grant = async (name: string, expiresAt: Date) => {
      const link = await insertTestAgentLink(person.id, organization.id, {
        projects: [project?.id ?? ""],
        name,
      });
      await db.insert(agentGrants).values({
        codeHash: name,
        organizationId: organization.id,
        agentLinkId: link.id,
        clientHash: "client",
        redirectUri: "http://localhost:8090/callback",
        codeChallenge: "c".repeat(43),
        expiresAt,
      });
    };
    await grant("lapsed", new Date(Date.now() - 60_000));
    await grant("waiting", new Date(Date.now() + 240_000));
  },
  counts: ["1 connector codes nobody exchanged"],
  async spared() {
    expect((await db.select().from(agentGrants)).map((row) => row.codeHash)).toEqual(["waiting"]);
    const links = await db
      .select({ name: agentLinks.name, revokedAt: agentLinks.revokedAt })
      .from(agentLinks)
      .orderBy(asc(agentLinks.name));
    expect(links.map((link) => [link.name, link.revokedAt === null])).toEqual([
      ["lapsed", false],
      ["waiting", true],
    ]);
  },
};
