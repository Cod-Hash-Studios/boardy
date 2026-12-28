/** The routes are in `./routes.ts`, mounted by `app.ts` alone. */

export {
  /** @public the address a proposal's page is served at (`proposals`). */
  boardFileUrl,
  /** @public the address a client's link shows a proposal's page at (`proposals`, PRP-19). */
  clientFileUrl,
} from "./addresses";
export { LARGEST_BODY_BYTES, largeBodyOf } from "./bodies";
export { checkScreens } from "./boot";
/** @public what `mcp` fills: a file of drawings drawn on its page. */
export { type Drawer, drawerHook } from "./drawer";
export {
  /** @public an element a lock holds is changed by nobody (`design`). */
  assertUnlocked,
  /** @public where two texts of a file differ (`design`). */
  stretchOf,
} from "./edits";
/** @public what `proposals` and `design` read of a file: its elements, their names and their ids. */
export { elementsOf, sizesOf } from "./elements";
export {
  knownLoads,
  /** @public the parts a screen shows, theirs included (`versions`, `design`). */
  shownBy,
} from "./html";
export { ID_ATTRIBUTE, keepIds, namesVersion, UNSHOWN, versionsOf, withIdsAt } from "./ids";
export { createScreensOrigin, namesScreensOrigin } from "./listener";
export {
  /** @public a file's tags, read once (`design`). */
  tagsOf,
} from "./markup";
export { nameOf } from "./names";
export {
  /** @public what a part is called as a component (`design`). */
  componentNamed,
  /** @public the parts a file uses by their tags (`design`). */
  componentsIn,
  /** @public what a part is as a component (`design`). */
  describedPart,
  /** @public what a file asks of its components (`design`). */
  faultsOf,
  /** @public whether a part declares what it is (`design`). */
  isComponent,
} from "./parts";
/** @public what `proposals` fills: a proposal's page, and the bytes they keep. */
export { type ProposalsOfScreens, proposalsHook, type ScreenRead } from "./proposals";
/** @public a board's screens held in their order, for a write on several of them (`proposals`). */
export {
  lockScreensOfBoard,
  /** @public the parts of several boards at once (`design`). */
  partPlaces,
  /** @public a board's parts, which a version records (`versions`). */
  partsOfBoard,
  type ScreenRow,
  /** @public the screens shown among those named: `comments` reads a thread's screen through it. */
  screensById,
  /** @public a board's shown screens, which a version records (`versions`). */
  screensOfBoard,
  /** @public a part's file as a version records it. */
  type VersionPart,
  /** @public a screen's place and file as a version records them. */
  type VersionPlace,
} from "./queries";
export {
  /** @public the organization's room, judged before the store is written, then under its lock (`proposals`). */
  assertRoomFor,
  assertWithinBounds,
  boundedText,
  /** @public the project's sheet changed from the one read (`design`). */
  changeVariables,
  /** @public the element a thread is pinned on (`comments`). */
  elementUnder,
  /** @public the refusal of a file written since it was read (`design`). */
  fileChanged,
  /** @public `versions` holds the images a board's objects name while a version lives. */
  holdBoardImages,
  /** @public `versions` holds a version's files while it lives. */
  holdFiles,
  /** @public the ids its screens still hold, by which a thread's element is said lost (`comments`). */
  idsOfScreens,
  /** @public the images some files name that another project lacks (`design`). */
  imagesBeside,
  /** @public a page written in the shell, as an effect is shown (`design`). */
  laidPage,
  /** @public whether the caller may change the project's sheet (`design`). */
  mayEditProject,
  /** @public an image awaited while its drawing is owed (`proposals`). */
  onceDrawn,
  /** @public a page's prototype as a version held it (`versions`). */
  prototypeThen,
  /** @public the files one request reads at once (`proposals`). */
  READS,
  /** @public a board's components, each with its page and its places (`design`). */
  readComponents,
  /** @public a file of a screen, as text (`proposals`). */
  readHtml,
  /** @public the files a design change made, read again to undo it (`design`). */
  readParts,
  readPaths,
  /** @public a board's files, which `design` surveys. */
  readSources,
  /** @public a component with the files that use it (`design`). */
  readUsedPart,
  /** @public `versions` releases them when the version goes. */
  releaseFiles,
  /** @public the right to a project, whose sheet tokens are brought to (`design`). */
  requireProject,
  /** @public `versions`' restore of a board's parts. */
  restoreBoardParts,
  /** @public `versions`' restore of a board's screens: the lacking archived, the held brought back. */
  restoreBoardScreens,
  type SourceFile,
  type Sources,
  /** @public screens as versions held them (`versions`). */
  screensThen,
  /** @public the project's sheet, which a delivery keeps (`versions`). */
  sheetOf,
  /** @public what a link sends, counted before the store takes it (`proposals`). */
  spendSent,
  storeFile,
  /** @public the ids a proposal needs, written in the screen it stands behind. */
  storeIds,
  /** @public several files rewritten as one change (`design`). */
  storeRewrites,
  /** @public files as a delivery left them, read again (`design`). */
  textsOf,
  tokenOf,
} from "./service";
/** @public what `versions` fills: the files a version holds, which its addresses serve. */
export { type VersionFiles, versionFilesHook } from "./version-files";
export {
  /** @public a proposal's page drawn as a screen's is (`proposals`). */
  drawnAt,
} from "./work";
export {
  /** @public the screens a section holds, at any depth (`proposals`, `versions`). */
  screensOfSection,
} from "./work-layouts";
