/** The routes are in `./routes.ts`, mounted by `app.ts` alone. */
export {
  /** @public a page's batch, which `screens` sends for a file of drawings. */
  changePage,
  /** @public the box a drawing covers, for `screens`' image of a section. */
  extentOf,
} from "./changes";
export {
  /** @public what `screens` fills with each board's preview. */
  type BoardCovers,
  /** @public what `screens` fills with the screens a board counts. */
  type BoardFigure,
  type BoardPreviews,
  /** @public told before a change by hand is applied, filled by `versions` (HIS-01). */
  type BoardWrite,
  boardFiguresHook,
  boardWriteHook,
  /** @public the rule a change's `base` is judged by, which `screens` applies to its rows. */
  changedSince,
  /** @public a file of a board's synced folder written or deleted, told by `screens`, filled by `live`. */
  type FolderChange,
  folderChangedHook,
  /** @public a zone or a section moved, the screens it holds following it (`screens`). */
  type HeldMove,
  holdBoard,
  /** @public what `screens` fills with a page's screens. */
  type PageContent,
  pageContentHook,
  /** @public screens sent to another page with what holds them (`screens`). */
  type SentScreens,
  type Skipped,
} from "./content";
/** @public a board's own rows written whole, for `screens`' copy of a board (BRD-47). */
export { type BoardCopy, insertBoardCopy } from "./copy";
/** @public the paths of a page, which `versions` tells as one held them. */
export { flowsOf } from "./flows";
/** @public a screen's groups, lock and layer once changed, as a section's (`screens`). */
export { heldAfter } from "./format";
export {
  /** @public the board a public link opens, for `live`'s word of who reads it (BRD-41). */
  boardOfPublicLink,
} from "./public-link";
export {
  /** @public the board a token plays and the screen it shows, for `live`'s word of who is there (BRD-73). */
  boardPlayedBy,
  /** @public what a published prototype shows, which its addresses open alone (`screens`' origin). */
  type PublishedFiles,
  /** @public */
  publishedFiles,
} from "./publications";
/** What `screens`, above it, reads of a board, its pages and their zones and sections. */
export {
  type BoardRow,
  bumpPage,
  findBoard,
  findNode,
  findPage,
  /** @public the order that writes or drops a holder before what it holds (`versions`). */
  holdersFirst,
  imageKeysOf,
  liveBoardsOf,
  livePagesOf,
  lockBoard,
  lockPage,
  type NodeRow,
  nodesOf,
  /** @public zones and sections re-laid around a screen measured taller (`screens`' reflow). */
  reshapeNodes,
  setOpenPass,
  touchBoard,
} from "./queries";
export {
  /** @public a zone, a section or an object as a version holds it (`versions`). */
  type ArrangedNode,
  /** @public a page as a version holds it (`versions`). */
  type ArrangedPage,
  /** @public `versions`' restore of a board's pages and what they hold but their screens. */
  restoreArrangement,
} from "./restore";
export {
  boardGone,
  /** @public the board a page or a node sits on, for `live`'s filter of a guest's changes. */
  boardsHolding,
  /** @public a first board, which `start` makes. */
  createBoard,
  /** @public a page as its route reads it, which a file of drawings is composed on (`screens`). */
  getPage,
  pageGone,
  /** @public a board the caller may reach with an access, else `BOARD_NOT_FOUND` (`live`'s room, `screens`). */
  requireBoard,
  shownNodesOf,
} from "./service";
