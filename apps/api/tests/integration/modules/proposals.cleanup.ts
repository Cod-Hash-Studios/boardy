import { expect } from "bun:test";
import { sql } from "drizzle-orm";
import {
  boards,
  projects,
  proposalLinks,
  proposalOpinions,
  proposals,
} from "../../../src/db/schema";
import { CLOSED_LINK_DAYS } from "../../../src/modules/proposals/maintenance";
import type { CleanupShare } from "../../helpers/cleanup";
import { db } from "../../helpers/db";

/** `proposals`' share of the cleanup: a client's link closed for long goes, unless it signs an opinion. */
export const PROPOSALS_CLEANUP: CleanupShare = {
  async seed({ id: organizationId }) {
    const [project] = await db
      .insert(projects)
      .values({ organizationId, name: "Pomelo", logoColor: "#ff7a45" })
      .returning({ id: projects.id });
    const [board] = await db
      .insert(boards)
      .values({ organizationId, projectId: project?.id ?? "", name: "Maquettes" })
      .returning({ id: boards.id });
    const boardId = board?.id ?? "";
    const link = (name: string, expires: number, revoked: number | null = null) => ({
      organizationId,
      boardId,
      name,
      places: [],
      tokenHash: name,
      expiresAt: sql`now() + make_interval(days => ${expires})`,
      revokedAt: revoked === null ? null : sql`now() + make_interval(days => ${revoked})`,
    });
    const long = -CLOSED_LINK_DAYS - 1;
    const made = await db
      .insert(proposalLinks)
      .values([
        link("expired", long),
        link("taken back", 60, long),
        link("signs", long),
        link("closed since", -1),
        link("open", 7),
      ])
      .returning({ id: proposalLinks.id, name: proposalLinks.name });
    const place = crypto.randomUUID();
    const difference = { mood: {}, layout: [], content: [] };
    const [proposal] = await db
      .insert(proposals)
      .values({
        organizationId,
        boardId,
        sectionId: place,
        letter: "A",
        name: "Studio",
        note: "",
        difference,
        sizeBytes: 2,
      })
      .returning({ id: proposals.id });
    await db.insert(proposalOpinions).values({
      organizationId,
      linkId: made.find(({ name }) => name === "signs")?.id ?? "",
      place,
      proposalId: proposal?.id ?? "",
      words: "Oui",
      version: "1.a",
    });
  },
  counts: ["2 clients' links closed"],
  async spared() {
    const left = await db.select({ name: proposalLinks.name }).from(proposalLinks);
    expect(left.map(({ name }) => name).sort()).toEqual(["closed since", "open", "signs"]);
  },
};
