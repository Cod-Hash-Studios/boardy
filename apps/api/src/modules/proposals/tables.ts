import type { TableDescriptor } from "../../db/table-descriptor";
import { proposalLinks, proposalOpinions, proposalScreens, proposals } from "./schema";

/** Listed by `db/tables.ts`. Ranked last: a proposal is written once its board's screens are held. */
export const PROPOSALS_TABLES = [
  {
    table: proposals,
    tenancy: "tenant",
    lockRank: 17,
    unkeyed: [
      {
        column: proposals.sectionId,
        reason:
          "a section, which a version restored deletes and writes again under its id: a key would take its proposals with it",
      },
      {
        column: proposals.authorAgentLinkId,
        reason:
          "an agent link, of `agents`: a proposal keeps its writer's id, named while the link's row is kept",
      },
      {
        column: proposals.decidedThroughAgentLinkId,
        reason:
          "an agent link, of `agents`: a decision keeps the id of the one that handed it on, named while the link's row is kept",
      },
    ],
  },
  {
    table: proposalScreens,
    tenancy: "tenant",
    objectColumns: [
      { column: proposalScreens.baseKey, purpose: "screens.file" },
      { column: proposalScreens.fileKey, purpose: "screens.file" },
      { column: proposalScreens.beforeKey, purpose: "screens.file" },
      { column: proposalScreens.imageKey, purpose: "screens.image" },
    ],
  },
  { table: proposalLinks, tenancy: "tenant" },
  {
    table: proposalOpinions,
    tenancy: "tenant",
    unkeyed: [
      {
        column: proposalOpinions.place,
        reason:
          "a screen or a section, one of its link's places: it goes with the proposal it prefers there",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
