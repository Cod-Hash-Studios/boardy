import { defineHook } from "../../common/hooks";
import type { Reach } from "../../common/reach";
import type { Grant } from "../../db/tenant";

/**
 * One figure for many projects in one query: for a person, what they may open; for `null`, all of it
 * (what a project holds when it is archived).
 */
export type ProjectFigure = (
  grant: Grant,
  reach: Reach | null,
  projectIds: readonly string[],
) => Promise<Map<string, number>>;

/** The live boards of each project, filled by `boards`, above `projects`. */
export const projectBoardsHook = defineHook<ProjectFigure>("projects.boards");

/** The agents linked to each project, whoever reads them, filled by `agents`, above `projects`. */
export const projectAgentsHook = defineHook<ProjectFigure>("projects.agents");
