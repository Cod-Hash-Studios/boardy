/** The routes are in `./routes.ts`, mounted by `app.ts` alone. */
export {
  /** @public what `boards` and `agents` fill with their figures of a project. */
  type ProjectFigure,
  projectAgentsHook,
  projectBoardsHook,
} from "./figures";
export {
  /** @public a first project, which `start` makes. */
  createProject,
  /** @public the projects a caller sees, with their access: where `screens` may copy a board to (BRD-47). */
  listProjects,
  /** @public the live projects `boards` searches across (BRD-45). */
  liveProjectIds,
  /** @public the live projects' names, which the recent boards show (BRD-49). */
  liveProjectNames,
  /** @public a project as a share sees it: `boards` reads whether a board's project waits archived. */
  projectTarget,
} from "./service";
