import { expect } from "bun:test";
import { sql } from "drizzle-orm";
import { boardPages, boards, liveContext, projects } from "../../../src/db/schema";
import { CONTEXT_KEPT_SECONDS } from "../../../src/modules/live/maintenance";
import type { CleanupShare } from "../../helpers/cleanup";
import { db } from "../../helpers/db";
import { insertTestUser } from "../../helpers/factories";

/** `live`'s share of the cleanup: a context no tab refreshed for a while goes, a fresh one stays. */
export const LIVE_CLEANUP: CleanupShare = {
  async seed(organization) {
    const person = await insertTestUser();
    const [project] = await db
      .insert(projects)
      .values({
        organizationId: organization.id,
        name: "Pomelo",
        logoColor: "#ff7a45",
      })
      .returning({ id: projects.id });
    const [board] = await db
      .insert(boards)
      .values({
        organizationId: organization.id,
        projectId: project?.id ?? "",
        name: "Maquettes app",
      })
      .returning({ id: boards.id });
    const [page] = await db
      .insert(boardPages)
      .values({
        organizationId: organization.id,
        boardId: board?.id ?? "",
        name: "Page 1",
        position: 0,
      })
      .returning({ id: boardPages.id });
    const row = (connection: string, age: number) => ({
      connection,
      organizationId: organization.id,
      userId: person.id,
      boardId: board?.id ?? "",
      pageId: page?.id ?? "",
      selection: [],
      view: { x: 0, y: 0, w: 1, h: 1 },
      refreshedAt: sql`now() - make_interval(secs => ${age})`,
    });
    await db.insert(liveContext).values([row("stale", CONTEXT_KEPT_SECONDS + 60), row("fresh", 5)]);
  },
  counts: ["1 stale board contexts"],
  async spared() {
    const left = await db.select({ connection: liveContext.connection }).from(liveContext);
    expect(left.map((r) => r.connection)).toEqual(["fresh"]);
  },
};
