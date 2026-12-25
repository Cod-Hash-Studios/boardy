import { z } from "zod";
import { booleanQuerySchema, sha256Schema } from "../../inputs";
import { BOARD_LIMITS } from "../boards/limits";
import { ASSET_TYPES, EXPORT_KINDS, IMAGE_SIZES, STYLE_PROPERTIES } from "./enums";
import { PACKAGE_LIMITS, SCREEN_LIMITS } from "./limits";

/**
 * A screen's file name, unique in its board: lowercase letters, digits, `.`, `_` and `-`, ending in
 * `.html`. No slash and no `..` can be written, so a path never leaves its board (the plan's threats).
 */
export const SCREEN_PATH_PATTERN = /^[a-z0-9][a-z0-9._-]{0,120}\.html$/;
/** A part's name, `parts/<name>` its path. */
export const PART_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,60}\.html$/;
/** A project's asset, `assets/<name>` its address in a screen. */
export const ASSET_NAME_PATTERN = new RegExp(
  `^[a-z0-9][a-z0-9_-]{0,100}\\.(${Object.keys(ASSET_TYPES).join("|")})$`,
);

const noDots = (value: string) => !value.includes("..");

export const screenPathSchema = z
  .string()
  .regex(SCREEN_PATH_PATTERN, "A screen's path is like home.html")
  .refine(noDots, "A screen's path holds no ..");
export const partNameSchema = z
  .string()
  .regex(PART_NAME_PATTERN, "A part's name is like nav.html")
  .refine(noDots, "A part's name holds no ..");
export const assetNameSchema = z
  .string()
  .regex(ASSET_NAME_PATTERN, "An asset's name is like logo.png")
  .refine(noDots, "An asset's name holds no ..");

/** A file of drawings' name under `drawings/`: a part's, in JSON. */
export const drawingsNameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,60}\.json$/, "A file of drawings' name is like map.json");

/** A file of drawings: the page, by name or id, and `add` as the `draw` tool takes it, judged there. */
export const drawingsFileSchema = z.strictObject({
  page: z.string().min(1).max(200),
  add: z.array(z.unknown()).min(1).max(BOARD_LIMITS.changesPerBatch),
});

export const screenParamSchema = z.object({ id: z.uuid(), path: screenPathSchema });
export const partParamSchema = z.object({ id: z.uuid(), name: partNameSchema });
export const assetParamSchema = z.object({ id: z.uuid(), name: assetNameSchema });

/**
 * An address to send an asset's raw bytes to, asked before they are sent: its name, its type and its
 * exact size in bytes, which the address holds the bytes to.
 */
export const uploadAddressQuerySchema = z.object({
  name: assetNameSchema,
  mediaType: z.string().min(1).max(100),
  size: z.coerce.number().int().positive(),
});
export type UploadAddressQuery = z.infer<typeof uploadAddressQuerySchema>;

/** One address for a batch of files, which writes over those the project has only when asked to. */
export const uploadBatchQuerySchema = z.object({ overwrite: booleanQuerySchema.optional() });
export const sectionImageParamSchema = z.object({ id: z.uuid(), sectionId: z.uuid() });

const titleSchema = z.string().trim().min(1).max(SCREEN_LIMITS.title);
const size = z.number().min(SCREEN_LIMITS.minSize).max(SCREEN_LIMITS.maxSize);

/**
 * The SHA-256 of the file as its writer read it, for a write made from what it read: another write
 * since is refused 412, never overwritten.
 */
const base = sha256Schema.optional();

/**
 * A screen written whole. Its place is read on its creation alone: once on the board, a person or an
 * agent moves it through the page's batch. Its bytes are bounded by the service, which counts UTF-8.
 */
export const putScreenSchema = z.object({
  html: z.string().min(1),
  base,
  title: titleSchema.optional(),
  /** The page it lands on: the board's first by default. */
  pageId: z.uuid().optional(),
  /** The zone or section holding it. */
  parentId: z.uuid().nullable().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  w: size.optional(),
  h: size.optional(),
});
export type PutScreenInput = z.infer<typeof putScreenSchema>;

/** A number said in an address, where every value is text. */
const numberInText = z
  .string()
  .regex(/^-?\d{1,9}(\.\d+)?$/, "A number, as 80 or -12.5")
  .transform(Number);
/** By its name, as the board shows it, or by its id. */
const nameOrIdSchema = z.string().min(1).max(200);

/** Where a new screen sent from a terminal lands, said after its path: `home.html?x=80&y=80&w=1200`. */
export const sentPlaceSchema = z.strictObject({
  title: titleSchema.optional(),
  page: nameOrIdSchema.optional(),
  section: nameOrIdSchema.optional(),
  x: numberInText.optional(),
  y: numberInText.optional(),
  w: numberInText.pipe(size).optional(),
  h: numberInText.pipe(size).optional(),
});
export type SentPlace = z.infer<typeof sentPlaceSchema>;

/**
 * A screen's title, its file's name, its page: each absent is left as it is. A new path is its
 * file's name from then on, for the connector and a link's folder alike; what other screens link by
 * its old name is not rewritten. Another page of its board takes it out of its section, its place
 * kept.
 */
export const updateScreenSchema = z
  .object({
    title: titleSchema.optional(),
    path: screenPathSchema.optional(),
    pageId: z.uuid().optional(),
    /** The height asked, its frame's floor: a content that is taller keeps its own. */
    h: z.number().min(SCREEN_LIMITS.minSize).max(SCREEN_LIMITS.maxSize).optional(),
    /** PRO-12: its page's prototype starts at it, in the place of the one that did; or no longer. */
    starts: z.boolean().optional(),
  })
  .refine(
    (input) => Object.values(input).some((value) => value !== undefined),
    "Give a title, a path, a page, a height or whether it starts the prototype",
  );
export type UpdateScreenInput = z.infer<typeof updateScreenSchema>;

export const putPartSchema = z.object({ html: z.string(), base });
export type PutPartInput = z.infer<typeof putPartSchema>;

export const putVariablesSchema = z.object({ css: z.string(), base });
export type PutVariablesInput = z.infer<typeof putVariablesSchema>;

/**
 * A file's bytes in base64, since the API reads JSON alone. Its type is sniffed from the bytes, never
 * believed: `mediaType` must agree with them.
 */
export const fileUploadSchema = z.object({
  mediaType: z.string().min(1).max(100),
  data: z.base64().min(1),
});
export type FileUploadInput = z.infer<typeof fileUploadSchema>;

/** A file for a board: its bytes, or an image or a video its project holds already, by its name. */
export const boardFileInputSchema = fileUploadSchema
  .partial()
  .extend({ asset: assetNameSchema.optional() })
  .refine(
    ({ asset, mediaType, data }) =>
      asset === undefined
        ? mediaType !== undefined && data !== undefined
        : mediaType === undefined && data === undefined,
    "Give a file's mediaType and data, or the asset's name alone",
  );
export type BoardFileInput = z.infer<typeof boardFileInputSchema>;

/**
 * BRD-06: a video's upload in parts begun with its first part, in base64: what it is declared to be,
 * checked once whole.
 */
export const videoUploadSchema = z.object({
  mediaType: z.string().min(1).max(100),
  /** In bytes. */
  size: z.int().positive(),
  /** Its SHA-256, hexadecimal. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/i),
  data: z.base64().min(1),
});
export type VideoUploadInput = z.infer<typeof videoUploadSchema>;

/** A part of a video after its first, in base64, numbered from 2; the last makes it whole. */
export const videoPartSchema = z.object({
  upload: z.string().min(1).max(2000),
  part: z
    .int()
    .min(2)
    .max(Math.ceil(SCREEN_LIMITS.videoBytes / SCREEN_LIMITS.videoPartBytes)),
  data: z.base64().min(1),
});
export type VideoPartInput = z.infer<typeof videoPartSchema>;

/**
 * A board's copy (BRD-47): the project it goes to and the name it takes. `organizationId` names
 * another organization of the person's when the project is not of the one the request is made in.
 */
export const copyBoardSchema = z.object({
  projectId: z.uuid(),
  organizationId: z.uuid().optional(),
  name: z.string().trim().min(BOARD_LIMITS.nameMin).max(BOARD_LIMITS.name),
});
export type CopyBoardInput = z.infer<typeof copyBoardSchema>;

/** `embed`: the PNG itself comes in the answer, for a caller that cannot fetch its address (the connector). */
const embed = booleanQuerySchema.optional();
/** `wait`: the answer is held until the image is drawn, `IMAGE_WAIT` at most, for a caller that would only ask again. */
const wait = booleanQuerySchema.optional();
/** `previous`: the sheet another writer left, which the last writer replaced. */
export const variablesQuerySchema = z.object({ previous: booleanQuerySchema.optional() });
/** `since`: a former answer's `asOf`, for what changed on the board from then on. */
export const outlineQuerySchema = z.object({ since: z.iso.datetime().optional() });
export const imageQuerySchema = z.object({
  size: z.enum(IMAGE_SIZES).default("small"),
  embed,
  wait,
});
export type ImageQuery = z.infer<typeof imageQuerySchema>;
export const sectionImageQuerySchema = z.object({ embed, wait });
export type SectionImageQuery = z.infer<typeof sectionImageQuerySchema>;

/** `ahead`: a read ahead, which waits behind what a person looks at. */
const ahead = booleanQuerySchema.optional();
/** Values of one parameter, comma-separated, each once. */
const listed = (value: string) => [...new Set(value.split(","))];
export const packagesQuerySchema = z.object({
  screens: z.string().transform(listed).pipe(z.array(z.uuid()).min(1).max(PACKAGE_LIMITS.screens)),
  ahead,
});
export const packageFilesQuerySchema = z.object({
  paths: z
    .string()
    .transform(listed)
    .pipe(z.array(z.string().min(1).max(300)).min(1).max(PACKAGE_LIMITS.files)),
  ahead,
});

export const createExportSchema = z.union([
  /** One PNG at twice its size, or a zip of them. */
  z.strictObject({
    kind: z.literal(EXPORT_KINDS[0]),
    screens: z.array(z.uuid()).min(1).max(SCREEN_LIMITS.exportScreens),
  }),
  /** A page's or a section's screens, one a page, in the page's order. */
  z.strictObject({ kind: z.literal(EXPORT_KINDS[1]), page: z.uuid() }),
  z.strictObject({ kind: z.literal(EXPORT_KINDS[1]), section: z.uuid() }),
  /** The board's HTML, its parts, assets, fonts and variables, and an `index.html`. */
  z.strictObject({ kind: z.literal(EXPORT_KINDS[2]) }),
]);
export type CreateExportInput = z.infer<typeof createExportSchema>;

const at = z.int().nonnegative();
const where = z.enum(["before", "after", "inside"]);

/**
 * BRD-50: one change of a screen's element by hand in its page on the board, the element named by
 * its place among the file's elements (`at`, as the served page marks it): its words, as text, or
 * among the elements it holds; its removal; its place, by its inline `left` and `top`. All a page
 * may ask for (`./channel.ts`): nothing here brings an element its file did not hold.
 */
const pageEditSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), at, text: z.string().max(10_000) }),
  // Its words among the elements it holds: no element it did not hold, but a line break.
  z.object({ kind: z.literal("html"), at, html: z.string().max(50_000) }),
  z.object({ kind: z.literal("remove"), at }),
  z.object({
    kind: z.literal("place"),
    at,
    left: z.number().min(-100_000).max(100_000),
    top: z.number().min(-100_000).max(100_000),
  }),
]);

/**
 * A string, an address or an escape, whole: `x-url(` and `#url(` open no address, and `\s` takes
 * blanks that are none of CSS's.
 */
const WHOLE =
  /"(?:[^"\\\n\r\f]|\\.)*"|'(?:[^'\\\n\r\f]|\\.)*'|(?<![\w#@-]|[^\0-\x7f])url\([ \t\n\r\f]*(?:(?:[^ \t\n\r\f"'()\\]|\\.)+[ \t\n\r\f]*)?\)|\\./gi;
/** An address no string fills, once the whole ones are out. */
const CUT = /(?<![\w#@-]|[^\0-\x7f])url\((?![ \t\n\r\f]*\0)/i;
const CLOSES: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/**
 * Whether a value ends where it is read to, in a browser too: a bracket, a string or an address it
 * leaves open would take in what is written after it.
 */
export function isWhole(value: string): boolean {
  const bare = value.replace(WHOLE, (one) => (/^["']/.test(one) ? "\0" : " "));
  if (value.includes("\0") || /["'\\]|\/\*/.test(bare) || CUT.test(bare)) return false;
  const open: string[] = [];
  for (const letter of bare) {
    if ("([{".includes(letter)) open.push(letter);
    else if (letter in CLOSES && open.pop() !== CLOSES[letter]) return false;
  }
  return open.length === 0;
}

/**
 * Whether a value stays one: it ends no declaration, opens no block and loads nothing, nor brings a
 * string's quote written `&quot`.
 */
export const isStyleValue = (value: string): boolean =>
  !/[;{}<>&[\]\\]|\/\*|[\n\r\f]|(?:url|image|image-set|src)\(/i.test(value) && isWhole(value);
const styleValue = z.string().trim().min(1).max(200).refine(isStyleValue, "One value, no address");

const words = z.string().trim().min(1).max(500);
const assetPath = z
  .string()
  .startsWith("assets/")
  .refine((path) => assetNameSchema.safeParse(path.slice("assets/".length)).success);
const partPath = z
  .string()
  .startsWith("parts/")
  .refine((path) => partNameSchema.safeParse(path.slice("parts/".length)).success);

/** What a person adds to a screen: written by the API, never sent as markup. */
export const newElementSchema = z.discriminatedUnion("what", [
  z.object({ what: z.literal("title"), words }),
  z.object({ what: z.literal("text"), words }),
  z.object({ what: z.literal("button"), words }),
  z.object({ what: z.literal("block") }),
  z.object({ what: z.literal("image"), src: assetPath }),
  z.object({ what: z.literal("part"), src: partPath }),
]);
export type NewElement = z.infer<typeof newElementSchema>;

/**
 * What the board's own panels do besides. BRD-56: an element's name for people, `null` for the one
 * its words give; taken out of the page or put back; kept from every other change; moved beside or
 * into another. BRD-57: its look, by its inline style, `null` taking a value out; what an image
 * shows and how it is described. BRD-58: a twin of it after it; a new one beside or in it.
 */
export const screenEditSchema = z.discriminatedUnion("kind", [
  ...pageEditSchema.options,
  z.object({ kind: z.literal("name"), at, name: z.string().trim().min(1).max(60).nullable() }),
  z.object({ kind: z.literal("hide"), at, hidden: z.boolean() }),
  z.object({ kind: z.literal("lock"), at, locked: z.boolean() }),
  z.object({ kind: z.literal("move"), at, to: at, where }),
  z.object({
    kind: z.literal("style"),
    at,
    values: z.partialRecord(z.enum(STYLE_PROPERTIES), styleValue.nullable()),
  }),
  z.object({
    kind: z.literal("image"),
    at,
    src: assetPath.optional(),
    alt: z.string().trim().max(500).optional(),
  }),
  z.object({ kind: z.literal("duplicate"), at }),
  z.object({ kind: z.literal("add"), at, where, element: newElementSchema }),
]);
export type ScreenEdit = z.infer<typeof screenEditSchema>;

/**
 * BRD-55: `whole` answers every element on a line of its own, for who walks the tree on the board;
 * left out, the blocks that follow one another alike are one line.
 */
export const screenTreeQuerySchema = z.object({ whole: booleanQuerySchema.optional() });

/** What a board's files are searched for: whole lines or pieces of one, a line each, any of them. */
export const fileLinesQuerySchema = z.object({
  q: z
    .string()
    .transform((value) => [...new Set(value.split("\n"))])
    .pipe(z.array(z.string().min(1).max(200)).min(1).max(50)),
});

/** BRD-57: `places` marks each element of the file with its place (`data-cb-at`), as edits name it. */
export const screenFileQuerySchema = z.object({ places: booleanQuerySchema.optional() });

/** BRD-50: the changes a page made by hand asks for, read against the file it was served with. */
export const editScreenSchema = z.object({
  sha256: sha256Schema,
  edits: z.array(pageEditSchema).min(1).max(50),
});
export type EditScreenInput = z.infer<typeof editScreenSchema>;

/** The same, from the board's own panels. */
export const changeElementsSchema = z.object({
  sha256: sha256Schema,
  edits: z.array(screenEditSchema).min(1).max(50),
});
export type ChangeElementsInput = z.infer<typeof changeElementsSchema>;

/**
 * BRD-59: a change taken back, as the answer that made it said it: the file `sha256` names, its
 * characters from `start` to `end` written `text` again. Sealed: only what the API answered is one.
 */
export const takeBackSchema = z.object({
  sha256: sha256Schema,
  start: at,
  end: at,
  text: z.string().max(SCREEN_LIMITS.htmlBytes),
  seal: z.string().max(100),
});
export type TakeBackInput = z.infer<typeof takeBackSchema>;
