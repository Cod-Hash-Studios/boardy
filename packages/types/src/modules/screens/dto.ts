import { z } from "zod";
import { openEnum } from "../../open-enum";
import { ARCHIVED_KINDS } from "../archives/enums";
import {
  ELEMENT_KINDS,
  EXPORT_FAILURES,
  EXPORT_KINDS,
  EXPORT_STATUS,
  IMAGE_FAILURES,
  IMAGE_STATUS,
  SCREEN_FAULTS,
} from "./enums";
import { takeBackSchema } from "./inputs";

/**
 * One load a screen's origin will refuse, as data: the agent's tool words it, the API answers it in
 * English on a screen. `asset_missing` and `variables_missing` are read against what the project
 * holds when asked, so a file that arrived since is no longer named.
 */
export const screenWarningSchema = z
  .discriminatedUnion("kind", [
    /** A font host: `font` is the catalogue's slug to link instead, `null` when its address names none. */
    z.object({ kind: z.literal("font_host"), host: z.string(), font: z.string().nullable() }),
    /** A font host's family the catalogue lacks: its file goes in `assets/<slug>.woff2`. */
    z.object({
      kind: z.literal("font_absent"),
      host: z.string(),
      family: z.string(),
      slug: z.string(),
    }),
    /** Any other host: the file goes in `assets/`. */
    z.object({ kind: z.literal("external"), host: z.string() }),
    /** A `data:` address past 1 KB, read again on every read of the screen. */
    z.object({ kind: z.literal("data_address") }),
    /** `fonts/<slug>.css` outside the catalogue, which it lists. */
    z.object({ kind: z.literal("font_unknown"), path: z.string(), catalogue: z.array(z.string()) }),
    /** `assets/<name>` the project does not hold. */
    z.object({ kind: z.literal("asset_missing"), path: z.string() }),
    /** `variables.css` linked while the project has no sheet. */
    z.object({ kind: z.literal("variables_missing") }),
    /** Found by its drawing: a block sized by the viewport (`vh`), so the page's end is cut. */
    z.object({ kind: z.literal("viewport_bound") }),
    /** Found by its drawing: a block scrolling inside, not the document, cut at the frame. */
    z.object({ kind: z.literal("scrolls_inside") }),
    /** Found by its drawing: the page past `max` px, drawn cut there. */
    z.object({ kind: z.literal("past_height"), max: z.number() }),
  ])
  .meta({ id: "ScreenWarningDTO" });
export type ScreenWarningDTO = z.infer<typeof screenWarningSchema>;

/**
 * What does not hold in a screen (BRD-66): the first few of what is at fault, by its words, or by the
 * names of the files a link opens and the board does not hold, and how many there are.
 */
export const screenFaultSchema = z
  .object({
    kind: openEnum(SCREEN_FAULTS),
    named: z.array(z.string()),
    count: z.int().positive(),
  })
  .meta({ id: "ScreenFaultDTO" });
export type ScreenFaultDTO = z.infer<typeof screenFaultSchema>;

/** An element of a screen as a person reads it: what it is, and its own words, empty for one with none. */
export const elementNameSchema = z.object({ kind: z.enum(ELEMENT_KINDS), words: z.string() });
export type ElementNameDTO = z.infer<typeof elementNameSchema>;

/** A screen's image from afar, each address signed and short-lived; the last drawn kept while redrawn. */
export const screenImageSchema = z
  .object({
    /** 640 pixels wide; `null` until first drawn. */
    small: z.string().nullable(),
    /** 1280 pixels wide; `null` until first drawn. */
    large: z.string().nullable(),
    drawnAt: z.iso.datetime().nullable(),
    /** A newer write waits to be drawn: the addresses show the one before. */
    drawing: z.boolean(),
  })
  .meta({ id: "ScreenImageDTO" });
export type ScreenImageDTO = z.infer<typeof screenImageSchema>;

/** A screen as a write answers it, and as the agent's outline reads it. */
export const screenSchema = z
  .object({
    id: z.uuid(),
    boardId: z.uuid(),
    pageId: z.uuid(),
    parentId: z.uuid().nullable(),
    path: z.string(),
    title: z.string(),
    sha256: z.string(),
    size: z.int().nonnegative(),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    /** Its live address on the screens' origin, signed and short-lived. */
    url: z.string(),
    image: screenImageSchema,
    /**
     * What its origin will refuse to load, one line each, naming the form it takes instead:
     * `fonts.googleapis.com is not reached: link fonts/inter.css`. The file is kept as written.
     */
    warnings: z.array(z.string()),
    /** The parts it includes that the board does not hold: each shows as an empty element. */
    missingParts: z.array(z.string()),
    writtenAt: z.iso.datetime(),
    writtenByAgent: z.boolean(),
    /** What its frame shows, raised by a write of its file or of a part it includes. */
    version: z.int().positive(),
    revision: z.int().positive(),
  })
  .meta({ id: "ScreenDTO" });
export type ScreenDTO = z.infer<typeof screenSchema>;

/** A screen changed by hand, and what takes the change back while its file is the one it left. */
export const screenEditedSchema = screenSchema
  .extend({ undo: takeBackSchema })
  .meta({ id: "ScreenEditedDTO" });
export type ScreenEditedDTO = z.infer<typeof screenEditedSchema>;

/** A screen's or a part's file, read as JSON so no tab of the app's origin runs it. */
export const screenFileSchema = z
  .object({
    path: z.string(),
    sha256: z.string(),
    html: z.string(),
    /** Its `ETag`: the file's revision, which each write raises. */
    revision: z.int().positive(),
  })
  .meta({ id: "ScreenFileDTO" });
export type ScreenFileDTO = z.infer<typeof screenFileSchema>;

/** A line of a screen's tree: an element, or the first of several alike that follow one another. */
export interface ScreenTreeNodeDTO extends ElementNameDTO {
  /** Its place among the file's elements, for the version whose `sha256` the tree names. */
  at: number;
  /** Its id in the file, `null` while nothing refers to it (`docs/decisions/0033`). */
  id: string | null;
  /** Its words are the name a person gave it (BRD-56). */
  named?: true | undefined;
  /** Taken out of what the page shows, by hand (BRD-56). */
  hidden?: true | undefined;
  /** Kept from every change by hand until it is freed (BRD-56). */
  locked?: true | undefined;
  /**
   * Where the file holds it, which the lines skipped do not say, in a tree read whole: how many
   * elements it is, itself and all it holds, what holds it and what follows it there.
   */
  file?: { size: number; holder: number | null; next: number | null } | undefined;
  /** The others it stands for, built alike and saying something else; empty for one alone. */
  alike: { at: number; words: string }[];
  children: ScreenTreeNodeDTO[];
}
const screenTreeNodeSchema: z.ZodType<ScreenTreeNodeDTO> = elementNameSchema
  .extend({
    at: z.int().nonnegative(),
    id: z.string().nullable(),
    named: z.literal(true).optional(),
    hidden: z.literal(true).optional(),
    locked: z.literal(true).optional(),
    file: z
      .object({
        size: z.int().positive(),
        holder: z.int().nonnegative().nullable(),
        next: z.int().nonnegative().nullable(),
      })
      .optional(),
    alike: z.object({ at: z.int().nonnegative(), words: z.string() }).array(),
    get children() {
      return screenTreeNodeSchema.array();
    },
  })
  .meta({ id: "ScreenTreeNodeDTO" });

export const screenTreeSchema = z
  .object({ path: z.string(), sha256: z.string(), nodes: screenTreeNodeSchema.array() })
  .meta({ id: "ScreenTreeDTO" });
export type ScreenTreeDTO = z.infer<typeof screenTreeSchema>;

export const fileLinesSchema = z
  .object({
    /** How many lines hold it, in how many files: all of them, those not shown included. */
    total: z.number().int(),
    paths: z.string().array(),
    /** The first files' first lines, each clipped. */
    shown: z
      .object({
        path: z.string(),
        lines: z.object({ line: z.number().int(), text: z.string() }).array(),
      })
      .array(),
  })
  .meta({ id: "FileLinesDTO" });
export type FileLinesDTO = z.infer<typeof fileLinesSchema>;

export const partSchema = z
  .object({
    path: z.string(),
    sha256: z.string(),
    /** The paths of the live screens that include it, which its write changed. */
    usedBy: z.array(z.string()),
  })
  .meta({ id: "PartDTO" });
export type PartDTO = z.infer<typeof partSchema>;

export const assetSchema = z
  .object({ path: z.string(), sha256: z.string(), size: z.int().nonnegative() })
  .meta({ id: "AssetDTO" });
export type AssetDTO = z.infer<typeof assetSchema>;

/**
 * Where an asset's raw bytes are sent, once, by a `PUT` of the type and size asked, within its
 * minutes: no base64, nothing through a conversation. `command` is the one an agent runs.
 */
export const uploadAddressSchema = z
  .object({
    path: z.string(),
    url: z.string(),
    method: z.literal("PUT"),
    headers: z.object({ "Content-Type": z.string() }),
    size: z.int().positive(),
    expiresAt: z.string(),
    command: z.string(),
  })
  .meta({ id: "UploadAddressDTO" });
export type UploadAddressDTO = z.infer<typeof uploadAddressSchema>;

/**
 * One address for a batch of a board's files: each is sent after it, under its own path. `command`
 * sends a few assets, `folder` a whole folder, screens included.
 */
export const uploadBatchSchema = z
  .object({ url: z.string(), expiresAt: z.string(), command: z.string(), folder: z.string() })
  .meta({ id: "UploadBatchDTO" });
export type UploadBatchDTO = z.infer<typeof uploadBatchSchema>;

/** An image placed on a board (BRD-06): its key names it in the object, its address is signed. */
export const boardFileSchema = z
  .object({
    fileKey: z.string(),
    url: z.string(),
    /** For one copied from the project: its type, and an image's own size in pixels when its bytes say it. */
    mediaType: z.string().optional(),
    size: z.object({ w: z.int().positive(), h: z.int().positive() }).optional(),
  })
  .meta({ id: "BoardFileDTO" });
export type BoardFileDTO = z.infer<typeof boardFileSchema>;

/**
 * A video's upload begun with its first part: what names it in each part after, the size of each
 * part but the last, and `file` when that first part was its last.
 */
export const boardVideoUploadSchema = z
  .object({ upload: z.string(), partBytes: z.int().positive(), file: boardFileSchema.nullable() })
  .meta({ id: "BoardVideoUploadDTO" });
export type BoardVideoUploadDTO = z.infer<typeof boardVideoUploadSchema>;

/** A video's part received: `file` once the last made it whole, `null` before. */
export const boardVideoPartSchema = z
  .object({ file: boardFileSchema.nullable() })
  .meta({ id: "BoardVideoPartDTO" });
export type BoardVideoPartDTO = z.infer<typeof boardVideoPartSchema>;

/** An organization's screens and bytes against the beta's bounds. */
export const boundsSchema = z
  .object({
    screens: z.int().nonnegative(),
    bytes: z.int().nonnegative(),
    limitScreens: z.int().positive(),
    limitBytes: z.int().positive(),
    /** Its owner is a platform admin: no bound holds. */
    unbounded: z.boolean(),
    /** Whom to call for more room, as the deployment names them; `null` when it names no one. */
    phone: z.string().nullable(),
  })
  .meta({ id: "BoundsDTO" });
export type BoundsDTO = z.infer<typeof boundsSchema>;

/** A screen's or a section's image: its address once drawn, `drawing` meanwhile (ask again). */
export const imageSchema = z
  .object({
    status: z.enum(IMAGE_STATUS),
    url: z.string().nullable(),
    /** The width drawn, in pixels: lowered past the drawing's bounds for a tall page. */
    width: z.int().positive().nullable(),
    drawnAt: z.iso.datetime().nullable(),
    /** What its drawing found it cannot show whole (a page bound to its viewport, one past `SCREEN_LIMITS.maxSize`). */
    warnings: z.array(screenWarningSchema),
    /** What its drawing found that does not hold in it. */
    faults: z.array(screenFaultSchema),
    /** A section's screens, by path, whose own drawing is still owed: its image shows them as they were. */
    owed: z.array(z.string()),
    /**
     * Why it is not drawn and will not be until the screen is written again: every attempt failed.
     * `null` while its drawing goes on, and once drawn.
     */
    failure: z.enum(IMAGE_FAILURES).nullable(),
    /** A section's screens, by path, given up on so: they are in no `owed`. */
    failed: z.array(z.string()),
    /**
     * What `url` answers and `data` holds, a media type: `image/webp` for a screen, lossless,
     * `image/png` for one an earlier release drew until it is encoded again, and for a section;
     * `null` until drawn. Name a file kept of it by this, never by a type assumed.
     */
    mediaType: z.string().nullable(),
    /** The image in base64, as `mediaType` says, once drawn and when asked for (`embed`); `null` otherwise. */
    data: z.base64().nullable(),
  })
  .meta({ id: "ImageDTO" });
export type ImageDTO = z.infer<typeof imageSchema>;

/**
 * A board's preview (PRJ-08): its first page as the browser of someone who edits it last showed it,
 * or, once the board changed with no one on it, drawn from its layout and its screens' images.
 */
export const boardPreviewSchema = z
  .object({ url: z.string(), drawnAt: z.iso.datetime() })
  .meta({ id: "BoardPreviewDTO" });
export type BoardPreviewDTO = z.infer<typeof boardPreviewSchema>;

/**
 * A board's copy, as its making answers it (BRD-47): where it is, which may be another organization
 * of the person's than the one the request was made in, so the answer holds no board to read there.
 */
export const boardCopySchema = z
  .object({
    id: z.uuid(),
    organizationId: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    /** What was copied: its pages, its screens. */
    pages: z.int(),
    screens: z.int(),
  })
  .meta({ id: "BoardCopyDTO" });
export type BoardCopyDTO = z.infer<typeof boardCopySchema>;

/**
 * Where a person may copy a board to (BRD-47): each organization they belong to, with the projects
 * of it they may create a board in. An agent link reads its own organization's, within its scope.
 */
export const copyDestinationSchema = z
  .object({
    organization: z.object({ id: z.uuid(), name: z.string() }),
    projects: z.array(z.object({ id: z.uuid(), name: z.string() })),
  })
  .meta({ id: "CopyDestinationDTO" });
export type CopyDestinationDTO = z.infer<typeof copyDestinationSchema>;

export const exportSchema = z
  .object({
    id: z.uuid(),
    boardId: z.uuid(),
    kind: z.enum(EXPORT_KINDS),
    status: z.enum(EXPORT_STATUS),
    /** Why it failed, once failed. */
    failure: z.enum(EXPORT_FAILURES).nullable(),
    /** Signed, valid until `expiresAt`, once ready. */
    url: z.string().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    revision: z.int().positive(),
  })
  .meta({ id: "ExportDTO" });
export type ExportDTO = z.infer<typeof exportSchema>;

/** A project's variables sheet as the synced folder reads it; `sha256` null while none is written. */
export const variablesSchema = z
  .object({
    path: z.literal("variables.css"),
    /** Empty while none is written: its screens link an empty sheet. */
    css: z.string(),
    sha256: z.string().nullable(),
  })
  .meta({ id: "VariablesDTO" });
export type VariablesDTO = z.infer<typeof variablesSchema>;

/** One screen of a board's outline: where it sits, and what its folder's file must hash to. */
export const outlineScreenSchema = z
  .object({
    id: z.uuid(),
    path: z.string(),
    title: z.string(),
    pageId: z.uuid(),
    page: z.string(),
    /** The zones and sections holding it, the outermost first, by their names. */
    sections: z.array(z.string()),
    sha256: z.string(),
    /** Read against the project as it is now: a file arrived since the screen's write is not named. */
    warnings: z.array(screenWarningSchema),
    /** What does not hold in it: found by its last drawing, and the links that lead nowhere now. */
    faults: z.array(screenFaultSchema),
    missingParts: z.array(z.string()),
    writtenByAgent: z.boolean(),
  })
  .meta({ id: "OutlineScreenDTO" });

/**
 * What a board's synced folder holds and its `PLAN.md` says:
 * each shown screen, each part with the screens including it, the project's variables sheet's hash,
 * and its assets, each at the board's signed, short-lived address, since no route reads an asset.
 */
export const boardOutlineSchema = z
  .object({
    boardId: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    /** By page in the board's order, then top to bottom, then left to right. */
    screens: z.array(outlineScreenSchema),
    parts: z.array(z.object({ path: z.string(), sha256: z.string(), usedBy: z.array(z.string()) })),
    variables: z.object({ path: z.literal("variables.css"), sha256: z.string().nullable() }),
    assets: z.array(
      z.object({
        path: z.string(),
        sha256: z.string(),
        size: z.int().nonnegative(),
        url: z.string(),
        /**
         * Whether the board loads it: a screen, a part one includes or the sheet one links. `null`
         * while a file that could is not read yet: never said unused on a guess.
         */
        used: z.boolean().nullable(),
      }),
    ),
    /** What a next read gives as `since`: a little before this answer, so nothing falls between. */
    asOf: z.iso.datetime(),
    /**
     * What changed since the moment asked, the rest of the answer being whole as ever. `null` when
     * none was asked, or when it cannot be told (a version restored, too long ago): read the whole.
     */
    changes: z
      .object({
        /** The pages made, renamed, re-ordered, or whose places, sections or drawings changed. */
        pages: z.array(z.uuid()),
        /** The screens written or renamed, by path; a height measured again is not one of them. */
        screens: z.array(z.string()),
        parts: z.array(z.string()),
        assets: z.array(z.string()),
        variables: z.boolean(),
        /** What went to the archives. */
        removed: z.array(z.object({ kind: z.enum(ARCHIVED_KINDS), name: z.string() })),
      })
      .nullable(),
  })
  .meta({ id: "BoardOutlineDTO" });
export type BoardOutlineDTO = z.infer<typeof boardOutlineSchema>;

/**
 * A screen's page kept on the machine: its document, the page as
 * the screens' origin serves it with each file of that origin as a placeholder naming its path, in
 * base64, never shown by the app; `key` names what the bytes are, and never names other bytes.
 */
export const screenPackageSchema = z
  .object({
    screenId: z.uuid(),
    /** `<screen id>@<version>.<tag>`: its content's version and what the board adds to every page. */
    key: z.string(),
    /** Its content's version (`ScreenPlaceDTO.version`) the document stands at. */
    version: z.int().positive(),
    document: z.base64(),
    /** The paths of its own origin it names, from the board's root. */
    names: z.array(z.string()),
  })
  .meta({ id: "ScreenPackageDTO" });

export const screenPackagesSchema = z
  .object({
    packages: z.array(screenPackageSchema),
    /** The screens asked that this board does not show. */
    absent: z.array(z.uuid()),
  })
  .meta({ id: "ScreenPackagesDTO" });
export type ScreenPackagesDTO = z.infer<typeof screenPackagesSchema>;

/** A file of a project a screen may name, as its package's index lists it. */
export const packageEntrySchema = z
  .object({
    path: z.string(),
    sha256: z.string(),
    mediaType: z.string(),
    size: z.int().nonnegative(),
  })
  .meta({ id: "PackageEntryDTO" });
export type PackageEntryDTO = z.infer<typeof packageEntrySchema>;

/**
 * The files of a board's project its screens may name, by path, read from the database alone: what
 * says whether a file kept on the machine is still the one a page would load. Sealed: its seal is
 * the board's `filesSeal` while nothing of it changed.
 */
export const packageIndexSchema = z
  .object({
    /** What every document of this release carries: a document of another is never laid. */
    tag: z.string(),
    /** The shell's address on the screens' origin. */
    shell: z.string(),
    files: z.array(packageEntrySchema),
    seal: z.string(),
  })
  .meta({ id: "PackageIndexDTO" });
export type PackageIndexDTO = z.infer<typeof packageIndexSchema>;

export const packageFileSchema = z
  .object({
    path: z.string(),
    sha256: z.string(),
    mediaType: z.string(),
    /** Its bytes in base64; a sheet's with its own files as placeholders, as a document's are. */
    data: z.base64(),
    /** A sheet's own files, by path from the board's root; empty for any other file. */
    names: z.array(z.string()),
  })
  .meta({ id: "PackageFileDTO" });
export type PackageFileDTO = z.infer<typeof packageFileSchema>;

export const packageFilesSchema = z
  .object({
    files: z.array(packageFileSchema),
    /** The paths a page reads from their address: unknown here, a video, or past the bound kept. */
    absent: z.array(z.string()),
  })
  .meta({ id: "PackageFilesDTO" });
export type PackageFilesDTO = z.infer<typeof packageFilesSchema>;
