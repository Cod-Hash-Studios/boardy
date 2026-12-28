/** The routes are in `./routes.ts`, mounted by `app.ts` alone. */
export {
  /** @public a project's or a board's purge takes its shares with it (`projects`, `boards`). */
  deleteSharesOn,
} from "./queries";
export {
  /** @public `accessOf` before an archive, for `live`'s guest told of a deletion. */
  accessBeforeArchive,
  accessOf,
  /** @public whether an access is wide enough, judged by `boards` and `screens`. */
  allows,
  /** @public `accessOf` for one person on many boards of a project, read by `boards`' list. */
  boardAccessesOf,
  /** @public the people on each board of a project, for its cards (`boards`). */
  boardPeopleOn,
  /** @public the onboarding's one write, which `start` makes with a first board. */
  finishOnboarding,
  /** @public what many members open at once, for the agents linked to projects (`agents`). */
  membersReach,
  openWaitingShares,
  /** @public the people on each project, for its figures (`projects`). */
  peopleOn,
  /** @public `accessOf` for one person on many projects, read by `projects`' list. */
  projectAccessesOf,
  /** @public which form the onboarding shows: `start` is for who was invited nowhere. */
  readOnboarding,
  /** @public the target `accessOf` takes, named by the modules that serve one. */
  type Target,
} from "./service";
export {
  /** @public the lookup `projects` and `boards` fill `targetsHook.holders` with. */
  type FindTargetHolder,
  /** @public the batched namer `projects` and `boards` fill `targetsHook.names` with. */
  type NameTargets,
  /** @public the resolver `projects` and `boards` fill `targetsHook` with. */
  type ResolveTarget,
  type TargetState,
  targetsHook,
} from "./targets";
