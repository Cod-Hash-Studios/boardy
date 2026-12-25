import { moduleRoutes } from "../routing";
import {
  changeComponent,
  changeDesign,
  changeTokens,
  checkDesign,
  importTokens,
  listComponents,
  previewDesign,
  readCode,
  readComponent,
  readDelivery,
  readDeliveryChanges,
  readLibrary,
  readTokenFiles,
  readTokens,
  startKit,
  surveyDesign,
  takeComponents,
  undoDesign,
} from "./service";

/** HTTP only: each operation calls one use case in `./service.ts`. */
const { router, mount } = moduleRoutes("design");

mount("GET /api/v1/boards/{id}/design-survey", {
  summary: "Survey a board's design",
  description:
    "What the screens asked for, and the parts they include, write in full: the colours, text sizes and corners close enough to be one, each group with the token that would hold it, how often and in which files each value stands; and the blocks drawn again and again, with every way they are written and the part each is, or could be. `last` names the board's last change not undone. The screens are those named in `screens`, a `section`'s, a `page`'s, else the whole board's. It changes nothing. For who may look at the board.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "PAGE_NOT_FOUND",
    "SECTION_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, query } }) => surveyDesign(caller, param.id, query),
});

mount("GET /api/v1/boards/{id}/design-tokens", {
  summary: "Read a board's design tokens",
  description:
    "The custom properties the project's `variables.css` gives every screen, in the order written: what each is for (a colour, a text size, a spacing, a corner, a shadow, a font), its value, and its value under each `data-theme` that writes it again. Empty without a sheet. For who may look at the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param } }) => readTokens(caller, param.id),
});

mount("GET /api/v1/boards/{id}/design-tokens/files", {
  summary: "Export a board's design tokens",
  description:
    "The project's tokens as files a repository keeps: `variables.css` as it stands, a Tailwind 4 theme with each `data-theme` after it, whose names the classes of `design-code` end with, and JSON. For who may look at the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param } }) => readTokenFiles(caller, param.id),
});

mount("POST /api/v1/boards/{id}/design-tokens/changes", {
  summary: "Change a theme's tokens",
  description:
    "Tokens of `variables.css` given other values under one `data-theme`, or, with `theme` null, the values every theme starts from. With `from`, the theme is added, starting from that one's values. Every other byte of the sheet is kept. `sha256` is the sheet's as `design-tokens` gave it: a sheet written since refuses the change, 412. `POST /api/v1/design-changes/{id}/undo` takes it back. For who may change the project.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PROJECT_NOT_FOUND",
    "CONFLICT",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => changeTokens(caller, param.id, json),
});

mount("POST /api/v1/boards/{id}/design-tokens/imports", {
  summary: "Import design tokens",
  description:
    "Tokens brought to the project's `variables.css` from `text`: a Tailwind 4 theme, a sheet of variables, or JSON in the Design Tokens Community Group's format, as Figma exports its variables. Without `sha256` nothing is written: the answer says which tokens the sheet lacks, which values change, and which are left out and why. With the `sha256` of that answer, the same is written as one change, which `POST /api/v1/design-changes/{id}/undo` takes back; a sheet written since refuses it, 412. Values under no theme go to `theme`, `null` for those every theme starts from. Only names and plain values are taken: an address, an `@import`, an expression never is. For who may change the project.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PROJECT_NOT_FOUND",
    "CONFLICT",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => importTokens(caller, param.id, json),
});

mount("POST /api/v1/boards/{id}/design-kits", {
  summary: "Start from a design kit",
  description:
    "Puts one of the product's design systems on a board: its tokens in the project's `variables.css`, with a dark theme, its components as the board's parts, and the screens that show them, on `pageId` or the board's first page. The names and the words are those of `locale`. Nothing that stands is written over: a token the sheet has keeps its value, a part or a screen its file, named in `kept`; asked for again, a kit gives what is missing alone. For who may change the project.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PAGE_NOT_FOUND",
    "PROJECT_NOT_FOUND",
    "CONFLICT",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => startKit(caller, param.id, json),
});

mount("GET /api/v1/boards/{id}/design-library", {
  summary: "List the boards to take components from",
  description:
    "The organization's other boards that hold components and that the caller may look at, the last changed first, 200 at most, each with its project's name; and in `changed` the components of this board taken from one of them whose original was written since: the file each is here (`sha256`), and whether it was changed here too (`edited`). For who may look at the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => readLibrary(caller, param.id),
});

mount("POST /api/v1/boards/{id}/design-library", {
  summary: "Take components from another board",
  description:
    "Components of the board `from`, copied as they stand, with those they use, the tokens they name that the project's `variables.css` lacks, and the images they show that the project lacks, all of it or nothing. A token, an image or a component this board or its project has stays as it is, named in `kept` when it differs, unless `over` names the component's file here: it is then written over, `id` undoing it (`POST /api/v1/design-changes/{id}/undo`), and one written since is refused 412. For who may look at `from` and change the board; its project too, when a token or an image is added.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PART_NOT_FOUND",
    "PROJECT_NOT_FOUND",
    "CONFLICT",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "RATE_LIMITED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => takeComponents(caller, param.id, json),
});

mount("GET /api/v1/boards/{id}/design-preview", {
  summary: "A screen to show an effect on",
  description:
    "A screen's page as the screens' shell takes it, each colour, text size and corner it writes in full read through a name of its own (`--cb-was-color-10241b`), so a style that gives those names or the project's tokens a value shows a change before it is written. For who may look at the board.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, query } }) => previewDesign(caller, param.id, query.file),
});

mount("GET /api/v1/boards/{id}/delivery", {
  summary: "What changed since the last delivery",
  description:
    "Each screen against what it was when last marked delivered (`POST /api/v1/boards/{id}/deliveries`): its own file, the parts it includes, the tokens it names; then the tokens and the parts changed with the screens they touch, and the screens gone since. For who may look at the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => readDelivery(caller, param.id),
});

mount("GET /api/v1/boards/{id}/delivery-changes", {
  summary: "A screen's code, before and after",
  description:
    "What differs between a screen's React code when last delivered and now, line by line, both written with the tokens of now.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SCREEN_NOT_FOUND"],
  handler: ({ caller, input: { param, query } }) =>
    readDeliveryChanges(caller, param.id, query.file),
});

mount("GET /api/v1/boards/{id}/design-code", {
  summary: "Read a file as React and Tailwind",
  description:
    "A screen, a part, or one element of it (`at`, as `data-cb-at` counts them), as a developer keeps it: React with Tailwind 4 classes, a token named wherever one holds the value, each `<cb-…>` a component with its props, imported from the repository's file when its part names one; in `css` what no class says; its HTML; and its components. Scripts, handlers and addresses that run are left out. For who may look at the board.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "PART_NOT_FOUND",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, query } }) => readCode(caller, param.id, query),
});

mount("GET /api/v1/boards/{id}/components", {
  summary: "List a board's components",
  description:
    "The board's parts as its components, by name: the settings each declares with their values, its states, its file in the project's repository, what it can be given, what is wrong in its own file, the screens that show it, by themselves or by another part, and the signed address, an hour at most, of a page showing it with each value and state. For who may look at the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param } }) => listComponents(caller, param.id),
});

mount("GET /api/v1/boards/{id}/components/{name}", {
  summary: "Read a component and its uses",
  description:
    "The component's own file with its SHA-256, and each place that uses it by its tag, in a screen or in another part: the file, its SHA-256, the place among the file's elements (`at`), and what it is given: the settings it says itself, its state, its words, `null` when it holds more than words. For who may look at the board.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "BOARD_NOT_FOUND",
    "PART_NOT_FOUND",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param } }) => readComponent(caller, param.id, param.name),
});

mount("POST /api/v1/boards/{id}/components/{name}/changes", {
  summary: "Change a component here or everywhere",
  description:
    "`here`: one use alone, named by its file and its place, is given settings, a state or words; `null` leaves the setting to the component. `everywhere`: the values the component's settings take where a use says none. `original`: its file written whole. `code`: the file of the project's repository that holds it, which the code of `design-code` imports. The last three are followed by every screen that shows it, each drawn again; a use keeps what it says itself. Read against the file `sha256` names: one written since is refused 412. `sha256` answers the file as it now stands, and `id` what undoes it (`POST /api/v1/design-changes/{id}/undo`), `null` when nothing differed. For who may change the board.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PART_NOT_FOUND",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) =>
    changeComponent(caller, param.id, param.name, json),
});

mount("GET /api/v1/boards/{id}/design-check", {
  summary: "Check files against the design system",
  description:
    "What the screens and the parts named in `files` write in full though a token of `variables.css` holds it: a colour no one would tell from the token's, a text size or a corner equal to it, each with its uses; and in `faults` what it asks of a component that is not there: a part the board lacks, a setting, a value, a state or a slot not declared, a component inside itself or past four files deep; and in `redrawn` the parts it draws again where it could use them. A file with none of these, or stands no longer, is left out. For who may look at the board.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "BOARD_NOT_FOUND", "SERVICE_UNAVAILABLE"],
  handler: ({ caller, input: { param, query } }) => checkDesign(caller, param.id, query.files),
});

mount("POST /api/v1/boards/{id}/design-changes", {
  summary: "Put tokens in a board's files",
  description:
    "Lines of a survey applied as one change, all of it or none: each opaque value a line names is given its token in the screens asked for and their parts, a token `variables.css` lacks is added to it, and a screen that loads no sheet is made to. Every other byte is kept. A file whose look would change beyond that is left whole and named in `skipped`: a part shown in a screen not asked for, a screen that gives one of the names a value of its own, one that cannot load the sheet. A file written by someone else meanwhile refuses the whole change, 412. For who may change the board.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "BOARD_NOT_FOUND",
    "PAGE_NOT_FOUND",
    "SECTION_NOT_FOUND",
    "SCREEN_NOT_FOUND",
    "PROJECT_NOT_FOUND",
    "CONFLICT",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param, json } }) => changeDesign(caller, param.id, json),
});

mount("POST /api/v1/design-changes/{id}/undo", {
  summary: "Undo a design change",
  description:
    "Each file still as the change left it is as it was before, byte for byte; one written again since, or gone, is left as it is and named in `kept`. The tokens added stay in `variables.css`. For who may change the board, and the project where the change wrote its sheet.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "NOT_FOUND",
    "PROJECT_NOT_FOUND",
    "CONFLICT",
    "REVISION_CHANGED",
    "FILE_TOO_LARGE",
    "ORGANIZATION_BOUNDS_REACHED",
    "SERVICE_UNAVAILABLE",
  ],
  handler: ({ caller, input: { param } }) => undoDesign(caller, param.id),
});

export { router as designRoutes };
