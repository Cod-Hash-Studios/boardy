/** The routes are in `./routes.ts`, mounted by `app.ts` alone. */
export {
  /** @public what `projects`, `boards` and `screens` fill `archivableHook` with. */
  type ArchivableKind,
  /** @public the entry a kind's owner and its followers are handed. */
  type ArchiveEntry,
  /** @public what an owner passes `archiveSubject` when it archives a row. */
  type ArchiveEntryInput,
  /** @public what follows a kind: shares, versions, what a project or a board holds. */
  type ArchiveSubscriber,
  archivableHook,
  archiveSubscribersHook,
  type PurgeHow,
  /** @public what a kind's restore answers besides done. */
  type RestoreRefusal,
} from "./kinds";
/** What left a board, for its outline (`screens`). */
export {
  archivedOfBoard,
  /** @public what waits in the archives follows what holds it to another page (`boards`). */
  sendEntriesToPage,
} from "./queries";
export {
  archiveSubject,
  /** @public what a version's restore brought back leaves the archives (`versions`). */
  forgetArchived,
  /** @public a purged project's, board's or page's held entries leave with it (`boards`). */
  purgeEntriesWithin,
  purgeExpiredArchives,
  /** @public a page's batch undoing its caller's deletion of a zone or a section (`boards`). */
  restoreSubject,
} from "./service";
