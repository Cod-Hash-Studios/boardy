import { pathOf } from "@app/types";
import { moduleRoutes } from "../routing";
import {
  addBoardFile,
  archiveScreen,
  boardLines,
  boardOutline,
  boardPreview,
  boardRoom,
  captureBoardPreview,
  changeScreen,
  copyBoard,
  copyDestinations,
  createExport,
  editScreen,
  getExport,
  getScreen,
  type PackageTiming,
  packageFiles,
  packageIndex,
  putAsset,
  putPart,
  putScreen,
  putVariables,
  readBounds,
  readPartFile,
  readScreenFile,
  readScreenTree,
  readVariables,
  screenImage,
  screenPackages,
  sectionImage,
  sendBoardVideoPart,
  startBoardVideo,
  takeBackEdit,
  uploadAddress,
  uploadBatch,
} from "./service";

/** HTTP only: each operation calls one use case in `./service/`. */
const { router, mount } = moduleRoutes("screens");

// A screen's or a part's file is read as JSON alone, and no answer of the app's origin runs it: an
// address opened in a tab shows text.
router.use("/api/v1/boards/:id/screens/*", async (c, next) => {
  await next();
  c.header("Content-Security-Policy", "default-src 'none'; sandbox");
});
router.use("/api/v1/boards/:id/parts/*", async (c, next) => {
  await next();
  c.header("Content-Security-Policy", "default-src 'none'; sandbox");
});

mount("PUT /api/v1/boards/{id}/screens/{path}", {
  summary: "Write a screen",
  description:
    "Its HTML whole, at most 2 MB: made at its path on the board's first page (or the page, the zone or section and the place asked), or changed in place. What its origin will refuse to load (an external font, script, stylesheet or image) is kept and answered in `warnings`, each naming the form it takes instead. Its image from afar is drawn after the write. An agent's alone, its link holding `write_screens` and its person `edit`. With `base`, the SHA-256 the file was read with, another write since is refused 412 `REVISION_CHANGED`.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PAGE_NOT_FOUND",
    "SCREEN_PARENT_INVALID",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => putScreen(caller, param.id, param.path, json),
});

mount("POST /api/v1/boards/{id}/screens/{path}/edits", {
  summary: "Change a screen's elements",
  description:
    "BRD-50. Changes made by hand on the board, each naming an element by its place among the file's elements (`at`, as the page served to the board marks it): its words, set as text on an element holding no other; its removal; its place, by its inline left and top. BRD-56: from the board's layers, its name; taken out of the page or put back; locked, which refuses every other change 409 `CONFLICT`; moved beside another or into it, alone in its request. BRD-57: its look, by its inline style, a value being a token's `var()` or written in full; the project's image it shows and its description. BRD-58: a twin after it, or a new title, text, button, block, image or part beside or in it, alone in its request. `undo` answers what takes the change back. Read against the file whose SHA-256 the page was served with: another write since is refused 412 `REVISION_CHANGED`. Written as a whole write is, with its history.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "CONFLICT",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => editScreen(caller, param.id, param.path, json),
});

mount("POST /api/v1/boards/{id}/screens/{path}/edits/undo", {
  summary: "Take a screen's change back",
  description:
    "BRD-59. The file as it was before a change by hand, given the `undo` that change answered; its own answer's `undo` makes the change again. While the file is the very one the change left: any write since is refused 412 `REVISION_CHANGED`.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => takeBackEdit(caller, param.id, param.path, json),
});

mount("GET /api/v1/boards/{id}/screens/{path}", {
  summary: "A screen's file",
  description:
    "Its HTML as JSON, with its SHA-256: no tab of the app runs it. With `places`, each element bears its place in the file (`data-cb-at`), by which an edit names it.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, query } }) =>
    readScreenFile(caller, param.id, param.path, query.places),
});

mount("GET /api/v1/boards/{id}/screens/{path}/tree", {
  summary: "A screen's elements, as a person reads them",
  description:
    "Its elements by what they are and say, never by their tags: a wrapper that adds nothing is skipped for what it holds, and three blocks or more that follow one another alike are one line, the others named in `alike`; with `whole`, each has its own. What a script makes, and what a part holds, is not there. `at` names an element for the version whose SHA-256 is answered; `id`, for good.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, query } }) =>
    readScreenTree(caller, param.id, param.path, query.whole),
});

mount("GET /api/v1/boards/{id}/screens/{path}/image", {
  summary: "A screen's image",
  description:
    "Its image from afar, 640 (`small`) or 1280 (`large`) pixels wide, at a signed, short-lived address once drawn for its last write; `drawing` meanwhile: ask again, or with `wait`, answered once it is drawn, within 20 seconds.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SCREEN_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) =>
    screenImage(caller, param.id, param.path, query),
});

mount("GET /api/v1/screens/{id}", {
  summary: "A screen",
  description: "Its place, its title, its addresses, its warnings and the parts it misses.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "SCREEN_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => getScreen(caller, param.id),
});

mount("PATCH /api/v1/screens/{id}", {
  summary: "Rename a screen, size its height, or move it to another page",
  description:
    "Its title, its path, its page or its height, each absent left as it is, against the revision read; its place on its page is the page's batch. A path another screen of the board holds is refused 409. On another page of its board it leaves its section for the page itself, its place kept. Its height `h` is a floor: a content that is taller keeps the height its drawing measures.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "SCREEN_NOT_FOUND",
    "PAGE_NOT_FOUND",
    "SCREEN_PATH_TAKEN",
  ],
  handler: ({ caller, input: { param, json }, revision }) =>
    changeScreen(caller, param.id, revision, json),
});

mount("DELETE /api/v1/screens/{id}", {
  summary: "Delete a screen",
  description: "Into the archives for 30 days; it leaves the organization's bounds meanwhile.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "SCREEN_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => archiveScreen(caller, param.id),
});

mount("PUT /api/v1/boards/{id}/parts/{name}", {
  summary: "Write a part",
  description:
    'Its HTML whole, at most 512 KB: every screen that includes it with `<boardy-part src="parts/<name>">` shows it on its next frame, its image drawn again. Answers the screens that include it. With `base`, the SHA-256 the file was read with, another write since is refused 412 `REVISION_CHANGED`; without it, so is a part another link wrote last.',
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => putPart(caller, param.id, param.name, json),
});

mount("GET /api/v1/boards/{id}/parts/{name}", {
  summary: "A part's file",
  description: "Its HTML as JSON, with its SHA-256.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "PART_NOT_FOUND",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param } }) => readPartFile(caller, param.id, param.name),
});

mount("GET /api/v1/boards/{id}/outline", {
  summary: "A board's outline",
  description:
    "What its synced folder holds: each shown screen (its path, its page and the zones and sections holding it, its title, its SHA-256, its warnings and the parts it misses), each part and the screens including it, the project's variables sheet's SHA-256, and its assets at the board's signed, short-lived address, each said used or not by the board. With `since`, the `asOf` of a former answer, `changes` names what changed from then on.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) => boardOutline(caller, param.id, query.since),
});

mount("GET /api/v1/boards/{id}/lines", {
  summary: "The lines of a board's files that hold a text",
  description:
    "Its screens' and parts' lines holding `q`, case ignored, several texts a line each: how many, every file that holds one, and the first 40 files' first five lines.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param, query } }) => boardLines(caller, param.id, query.q),
});

mount("GET /api/v1/boards/{id}/sections/{sectionId}/image", {
  summary: "A section's image",
  description:
    "Its screens' images laid out as on the page with what is drawn over them, 1280 wide, at a signed address once drawn for what it holds now; `drawing` meanwhile: ask again, or with `wait`, answered once it and its screens are drawn, within 20 seconds. `owed` names the screens whose own image is behind.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SECTION_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) =>
    sectionImage(caller, param.id, param.sectionId, query),
});

mount("PUT /api/v1/projects/{id}/variables", {
  summary: "Write the variables sheet",
  description:
    "The project's stylesheet, at most 256 KB, which its screens link as `variables.css`. Answers its path, its SHA-256 and its size. With `base`, the SHA-256 the file was read with, another write since is refused 412 `REVISION_CHANGED`; without it, so is a sheet another link wrote last.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PROJECT_NOT_FOUND",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => putVariables(caller, param.id, json),
});

mount("GET /api/v1/projects/{id}/variables", {
  summary: "The variables sheet",
  description:
    "The project's stylesheet and its SHA-256, empty and `null` while none is written. With `previous`, the one another writer left, which the last writer replaced. Read by who views the project, or any of its boards, whose screens link it.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "PROJECT_NOT_FOUND",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, query } }) => readVariables(caller, param.id, query.previous),
});

mount("PUT /api/v1/projects/{id}/assets/{name}", {
  summary: "Write an asset",
  description:
    "An image, a font or a 3D model of the project, at most 10 MB, in base64: PNG, JPEG, WebP, GIF, SVG, WOFF2 or GLB, its type read from its bytes and agreeing with its name. Its screens load it as `assets/<name>`; it counts in the organization's bytes.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PROJECT_NOT_FOUND",
    "FILE_TOO_LARGE",
    "FILE_TYPE_REFUSED",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => putAsset(caller, param.id, param.name, json),
});

mount("GET /api/v1/projects/{id}/upload-address", {
  summary: "An address to send an asset's raw bytes to",
  description:
    "Where a file of the project's assets goes in raw bytes rather than in base64, for an agent's terminal or any client: a `PUT` of exactly `size` bytes of `mediaType` to `url` on the screens' own origin, within 30 minutes, once. An image, a font or a 3D model (GLB) at most 10 MB, a video (MP4, WebM, QuickTime) at most 200 MB, its type agreeing with its name and read from its bytes as they arrive. The address answers 201 and the asset, as `PUT /api/v1/projects/{id}/assets/{name}` does, its screens loading it as `assets/<name>`; sent again, 409. `command` is the `curl` that sends it.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "PROJECT_NOT_FOUND",
    "FILE_TOO_LARGE",
    "FILE_TYPE_REFUSED",
  ],
  handler: ({ caller, input: { param, query } }) => uploadAddress(caller, param.id, query),
});

mount("GET /api/v1/boards/{id}/upload-batch", {
  summary: "One address to send a board's files to, from a terminal",
  description:
    "One address of the screens' own origin for a batch of a board's files, for an agent's terminal: a `PUT` of each file's bytes to `url` followed by its path, within 30 minutes: a screen (`home.html`), a part (`parts/nav.html`), the project's variables sheet (`variables.css`) one of its assets (`logo.png`, or `assets/logo.png`), each under the bounds of its own route, or a file of drawings (`drawings/map.json`, 1 MB and 1,000 drawings at most: `{page, add}`, `add` as the connector's `draw` takes it), which adds them to the page and asks the link to `arrange`. A new screen's place follows its path, as a query: `title`, `page` and `section` (a name or an id), `x`, `y`, `w`, `h`. An asset's type is read from its bytes and agrees with its name. A file there already is refused 409 unless `overwrite` was asked; a text that is the same is answered `unchanged`. The link is read again at each file, and sends at most 10,000 files or 5 GB in half an hour. `command` sends a few assets, `folder` a whole folder.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) =>
    uploadBatch(caller, param.id, query.overwrite ?? false),
});

mount("POST /api/v1/boards/{id}/files", {
  summary: "Send an image for the board, or take one its project holds",
  description:
    "An image at most 10 MB, in base64: PNG, JPEG, WebP or GIF, its type read from its bytes; or `asset`, the name of an image but an SVG, or of a video, among the project's assets, copied for the board with its type and its size in pixels answered. Answers its key, which the page's batch places as an image object, and its signed address.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "FILE_TOO_LARGE",
    "FILE_TYPE_REFUSED",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await addBoardFile(caller, param.id, json);
    return { data, location: pathOf("/api/v1/boards/{id}", { id: param.id }) };
  },
});

mount("POST /api/v1/boards/{id}/videos", {
  summary: "Begin sending a video for the board",
  description:
    "A video at most 200 MB, MP4, WebM or QuickTime, sent in parts since no request carries it whole: its type, its size and its SHA-256 declared here with its first part, in base64. Answers what names the upload in each part after, for 50 minutes, the size of each part but the last, and its file when the first part was its last, as `PUT` answers it. A video past the bound is refused before a byte is stored, one past the organization's bounds once its first part is.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "FILE_TOO_LARGE",
    "FILE_TYPE_REFUSED",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await startBoardVideo(caller, param.id, json);
    return { data, location: pathOf("/api/v1/boards/{id}", { id: param.id }) };
  },
});

mount("PUT /api/v1/boards/{id}/videos", {
  summary: "Send a part of a video",
  description:
    "A part of a video begun by `POST /api/v1/boards/{id}/videos`, in base64, numbered from 2, each of the size its start answered but the last. The last makes the video whole and checks it against what was declared: its size, its SHA-256, and its type read from its bytes. An upload begun more than 50 minutes ago, of another board, a part missing or unlike the size it should be, or bytes unlike those declared, is a 409 `CONFLICT`: the video is sent again from its start. Answers its key, which the page's batch places as an image object's `video`, and its signed address; `file` is null before the last.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "FILE_TOO_LARGE",
    "FILE_TYPE_REFUSED",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => sendBoardVideoPart(caller, param.id, json),
});

mount("GET /api/v1/boards/{id}/room", {
  summary: "The room left for a board's files",
  description:
    "Its organization's live screens and the bytes of its files against the beta's bounds, for who may write on the board: read before several screens are sent, so they are sent whole or not at all.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "FORBIDDEN", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => boardRoom(caller, param.id),
});

mount("GET /api/v1/boards/{id}/preview", {
  summary: "A board's preview",
  description: "Its first page drawn from afar, at a signed address; 404 while none is drawn.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "PREVIEW_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => boardPreview(caller, param.id),
});

mount("PUT /api/v1/boards/{id}/preview", {
  summary: "Send a board's preview",
  description:
    "The board's first page as the browser of someone who edits it shows it, in base64: WebP, PNG or JPEG, at most 600 kB, its type read from its bytes. It is the board's preview until the board, or a screen's image, changes after it.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "FILE_TOO_LARGE",
    "FILE_TYPE_REFUSED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => captureBoardPreview(caller, param.id, json),
});

mount("GET /api/v1/boards/{id}/copy-destinations", {
  summary: "Where a board may be copied to",
  description:
    "Each organization the caller belongs to, with the projects of it they may create a board in, the board's own organization first; one with no such project is left out. An agent link reads its own organization's, within its scope.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => copyDestinations(caller, param.id),
});

mount("POST /api/v1/boards/{id}/copies", {
  summary: "Copy a board",
  description:
    "The board copied whole into a project the caller may create a board in, of this organization or, named by `organizationId`, of another they belong to: its pages, its sections and objects, its screens and parts with their files, the images placed on it. Copied to another project, it brings the project's images and variables sheet its screens name, where that project has none by that name. Its history, comments, shares and public link are not copied; its screens' images are drawn again. An agent link copies within its own organization and scope.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PROJECT_NOT_FOUND",
    "BOARD_LIMIT_REACHED",
    "ORGANIZATION_BOUNDS_REACHED",
    "FILE_TOO_LARGE",
    "FILE_TYPE_REFUSED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: async ({ caller, input: { param, json } }) => {
    const copy = await copyBoard(caller, param.id, json);
    return { data: copy, location: pathOf("/api/v1/boards/{id}", { id: copy.id }) };
  },
});

mount("POST /api/v1/boards/{id}/exports", {
  summary: "Export a board",
  description:
    "Screens as PNG at twice their size (one, or a zip), a page or a section as a PDF one screen a page, or the board as an archive of its files with an `index.html`, read without Boardy. Drawn by a job: read the export until it is ready.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "PAGE_NOT_FOUND",
    "SECTION_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "EXPORT_TOO_LARGE",
    "EXPORT_LIMIT_REACHED",
  ],
  handler: async ({ caller, input: { param, json } }) => {
    const data = await createExport(caller, param.id, json);
    return { data, location: pathOf("/api/v1/exports/{id}", { id: data.id }) };
  },
});

mount("GET /api/v1/exports/{id}", {
  summary: "An export",
  description:
    "Its maker's: pending, ready with its signed address valid until `expiresAt` (24 hours), or failed.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "EXPORT_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => getExport(caller, param.id),
});

mount("GET /api/v1/organization/bounds", {
  summary: "The organization's bounds",
  description:
    "Its live screens and the bytes of its files against the beta's 5,000 screens and 5 GB; `unbounded` when its owner is a platform admin.",
  errors: ["NO_ACTIVE_ORGANIZATION", "FORBIDDEN"],
  handler: ({ caller }) => readBounds(caller),
});

/** A package's answer holds a screen's HTML as data: never rendered, even opened at its address. */
function packageAnswer(headers: Headers): PackageTiming {
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  const marks: string[] = [];
  return {
    set(name, value) {
      marks.push(`${name};dur=${Math.round(value * 10) / 10}`);
      headers.set("Server-Timing", marks.join(", "));
    },
  };
}

mount("GET /api/v1/boards/{id}/packages", {
  summary: "Screens' pages to keep on the machine",
  description:
    "Each screen's page as its origin serves it, its own files named by placeholders, in base64, for the board to keep and lay in the screens' shell. Never rendered here.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "RATE_LIMITED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, answerHeaders, input: { param, query } }) =>
    screenPackages(
      caller,
      param.id,
      query.screens,
      query.ahead === true,
      packageAnswer(answerHeaders),
    ),
});

mount("GET /api/v1/boards/{id}/package-index", {
  summary: "The files a board's screens may name",
  description:
    "Each file of the board's project a screen may name, by path, with its SHA-256, read from the database alone. Sealed: read again unchanged, it answers 304.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => packageIndex(caller, param.id),
});

mount("GET /api/v1/boards/{id}/package-files", {
  summary: "Files of screens' pages to keep on the machine",
  description:
    "The bytes of files a screen of the board may name, by path, in base64; a sheet with its own files as placeholders. What a page reads from its address is listed as absent.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "RATE_LIMITED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, answerHeaders, input: { param, query } }) =>
    packageFiles(caller, param.id, query.paths, query.ahead === true, packageAnswer(answerHeaders)),
});

export { router as screensRoutes };
