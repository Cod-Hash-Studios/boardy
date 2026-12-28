import { z } from "zod";
import { openEnum } from "../../open-enum";
import { SHARE_ACCESS } from "../access/enums";
import { hexColorSchema } from "../projects/dto";
import {
  DRAWN_FAULTS,
  DRAWN_WARNINGS,
  FACET_KINDS,
  NODE_KINDS,
  PUBLICATION_DEVICES,
  SKIP_REASONS,
} from "./enums";
import { BOARD_LIMITS } from "./limits";

const point = z.object({ x: z.number(), y: z.number() });

/** A line's widths past the thin one, the default: bold and extra bold, in its units. */
export const LINE_WIDTHS = [2, 4] as const;
/**
 * A line's unit past the page's own, the default: its width is so many times this many units of
 * the page. A line drawn with the page far out takes a large one (BRD-40), so it is as wide there
 * as one drawn close is at full size.
 */
export const LINE_UNITS = [2, 4, 8, 16, 32, 64] as const;
/** How a line is drawn when it is not a plain one. */
export const LINE_DASHES = ["dashed", "dotted"] as const;
/** A text's sizes besides the default, 20: small, large and extra large. */
export const TEXT_SIZES = [16, 28, 36] as const;
/** A text's faces besides the default, the plain one: hand-drawn, and code. */
export const TEXT_FONTS = ["hand", "code"] as const;
/** Where a shape's words stand across it. */
export const TEXT_ALIGNS = ["start", "center", "end"] as const;
/** How an arrow goes from an end to the other when it is not straight. */
export const ARROW_ROUTES = ["elbow", "curve"] as const;

/** A line's look, an arrow's and a shape's outline alike: each absent for the default, thin and plain. */
const line = {
  width: z.union(LINE_WIDTHS.map((width) => z.literal(width))).optional(),
  unit: z.union(LINE_UNITS.map((unit) => z.literal(unit))).optional(),
  dash: z.enum(LINE_DASHES).optional(),
};

/**
 * What all that stands on a page may carry (BRD-52), an object in its drawing, a section and a
 * screen beside their place: the groups it belongs to, the innermost first, which select and move it
 * with the others; a lock, which keeps it from being selected or moved; a layer, which draws it over
 * what has a lower one, all absent by default.
 */
export const held = {
  group: z.array(z.string().min(1).max(64)).min(1).max(8).optional(),
  locked: z.literal(true).optional(),
  layer: z.number().finite().optional(),
};

export type BoardHeld = z.infer<z.ZodObject<typeof held>>;

/** Degrees, clockwise, about the middle of its box, which stays that of the object unturned; absent, 0. */
export const angle = z.number().gt(-180).max(180).optional();

const written = {
  size: z.union(TEXT_SIZES.map((size) => z.literal(size))).optional(),
  font: z.enum(TEXT_FONTS).optional(),
};

/** How a run of a text is written, from a UTF-16 unit of it up to another (decision 0036). */
const mark = z
  .object({
    from: z.int().nonnegative(),
    to: z.int().positive(),
    bold: z.literal(true).optional(),
    italic: z.literal(true).optional(),
    strike: z.literal(true).optional(),
    code: z.literal(true).optional(),
    link: z
      .url({ protocol: /^(https|mailto)$/ })
      .max(BOARD_LIMITS.link)
      .optional(),
  })
  .meta({ id: "BoardTextMark" });
export type BoardTextMark = z.infer<typeof mark>;

export const marks = z.array(mark).max(BOARD_LIMITS.marks).optional();

/** Whether the marks are in order, none over another, and all in the text. */
function marksFit({ text = "", marks = [] }: { text?: string; marks?: BoardTextMark[] }): boolean {
  let end = 0;
  for (const { from, to } of marks) {
    if (from < end || to <= from) return false;
    end = to;
  }
  return end <= text.length;
}
const misplaced = {
  path: ["marks"],
  message: "Marks go in order, none over another, inside the text",
};

/** An arrow's words, `at` a part of its length from its start; absent, at its middle. */
export const label = z
  .object({
    text: z.string().max(BOARD_LIMITS.noteText),
    marks,
    at: z.number().min(0).max(1).optional(),
  })
  .refine(marksFit, misplaced)
  .optional();

/** What an object is, stored in `board_node.object`: drawn on the page, never inside a screen (BRD-06). */
export const boardObjectSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("arrow"),
      ...held,
      points: z.array(point).min(2).max(100),
      fromId: z.uuid().nullable(),
      toId: z.uuid().nullable(),
      /** `none` for a plain line; absent, it ends in an arrow's head. */
      head: z.literal("none").optional(),
      /** `arrow` for a head at its start too. */
      tail: z.literal("arrow").optional(),
      /** Absent, it is straight. `points` keep the bends a person placed; the engine finds the rest. */
      route: z.enum(ARROW_ROUTES).optional(),
      label,
      ...line,
    }),
    /** A line drawn freehand with the pencil (BRD-43): its points in order, from its corner. */
    z
      .object({
        kind: z.literal("draw"),
        ...held,
        points: z.array(point).min(2).max(BOARD_LIMITS.drawPoints),
        /** How hard it was pressed at each of them (BRD-65); absent, its speed tells it. */
        pressures: z.array(z.number().min(0).max(1)).max(BOARD_LIMITS.drawPoints).optional(),
        width: line.width,
        unit: line.unit,
      })
      .refine(({ points, pressures }) => !pressures || pressures.length === points.length, {
        path: ["pressures"],
        message: "One pressure for each point",
      }),
    z
      .object({
        kind: z.literal("note"),
        ...held,
        angle,
        text: z.string().max(BOARD_LIMITS.noteText),
        marks,
        ...written,
      })
      .refine(marksFit, misplaced),
    z
      .object({
        kind: z.literal("shape"),
        ...held,
        angle,
        shape: z.enum(["rectangle", "ellipse", "diamond"]),
        /** What fills it; absent, nothing does. */
        fill: hexColorSchema.optional(),
        /** Its corners rounded; absent, they are sharp. An ellipse has none. */
        round: z.literal(true).optional(),
        /** Its words, inside it. */
        text: z.string().max(BOARD_LIMITS.noteText).optional(),
        marks,
        align: z.enum(TEXT_ALIGNS).optional(),
        ...written,
        ...line,
      })
      .refine(marksFit, misplaced),
    /** An image sent by `POST /api/v1/boards/{id}/files`: its key names it, its address is answered on read. */
    z.object({
      kind: z.literal("image"),
      ...held,
      angle,
      fileKey: z.string().min(1).max(200),
      url: z.string().optional(),
      /**
       * A video it plays, sent in parts by `/api/v1/boards/{id}/videos`: the image is its first
       * frame, drawn until it plays and wherever a video is not (an archive, a preview).
       */
      video: z
        .object({ fileKey: z.string().min(1).max(200), url: z.string().optional() })
        .optional(),
    }),
  ])
  .meta({ id: "BoardObject" });
export type BoardObject = z.infer<typeof boardObjectSchema>;

/** A zone, a section or an object of a page, its place in the page's coordinates. */
export const boardNodeSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(NODE_KINDS),
    /** The zone or section that holds a section or an object; `null` on the page itself, as a zone is. */
    parentId: z.uuid().nullable(),
    /** A zone 0, its sections 1 to 4, an object 0 wherever it is held. */
    depth: z.int().min(0).max(BOARD_LIMITS.maxDepth),
    name: z.string(),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    object: boardObjectSchema.nullable(),
    /** A zone's or a section's own; an object's are in its drawing. */
    ...held,
    /**
     * A colour of its own, chosen by who arranges; `null` for the page's default, a zone's tint by
     * its id, a section's and an object's in the theme's own.
     */
    color: hexColorSchema.nullable(),
    revision: z.int().positive(),
  })
  .meta({ id: "BoardNodeDTO" });
export type BoardNodeDTO = z.infer<typeof boardNodeSchema>;

/** Where a screen sits on its page, as `screens` answers it. */
export const screenPlaceSchema = z
  .object({
    id: z.uuid(),
    /** The section or zone holding it, `null` on the page itself (BRD-04). */
    parentId: z.uuid().nullable(),
    ...held,
    title: z.string(),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    /** Its frame's height: its content's, measured when it is drawn, never under `frameH`. */
    h: z.number(),
    /** Its device frame's height, as written: the floor of `h`, and the viewport it plays in. */
    frameH: z.number(),
    /** What its last drawing could not show whole: marked beside its name. */
    drawnWarnings: z.array(z.enum(DRAWN_WARNINGS)),
    /** What it found that does not hold in it (BRD-66): marked there too. */
    faults: z.array(openEnum(DRAWN_FAULTS)),
    /** Its file's name, unique in the board. */
    path: z.string(),
    /** Its live address on the screens' origin, signed, at least an hour. */
    url: z.string(),
    /** Its image from afar, 640 wide, signed; the last drawn while a newer write is drawn, `null` until first drawn. */
    imageUrl: z.string().nullable(),
    /**
     * Its thumbnail, `SCREEN_LIMITS.thumbWidth` wide, signed: what a board draws of it from afar,
     * a few kilobytes; `null` until drawn, and on a screen last drawn before thumbnails were.
     */
    thumbUrl: z.string().nullable(),
    /** What moves in its first viewport, a silent loop as wide as its image; `null` where nothing does. */
    clipUrl: z.string().nullable(),
    /**
     * Its large image, `SCREEN_LIMITS.largeWidth` wide, signed: what a board draws of it seen
     * closer than its image from afar shows sharp; `null` until drawn.
     */
    largeUrl: z.string().nullable(),
    /**
     * Its sharp image, twice its width within `SCREEN_LIMITS.sharpPixels`, signed: what a board draws
     * of a wide screen near 100 % on a 2x display. `null` where the large one is as good (a phone's),
     * and until drawn.
     */
    sharpUrl: z.string().nullable(),
    /**
     * Where it shows in its page's far view, one picture of every screen's thumbnail laid out as on
     * the page (`SCREEN_LIMITS.sheetSide`): the picture's signed address and its place in it, in
     * pixels. `null` while the page has none, and for a screen moved or drawn again since.
     */
    far: z
      .object({ url: z.string(), x: z.number(), y: z.number(), w: z.number(), h: z.number() })
      .nullable(),
    /**
     * A page sized by its viewport (`100vh`): its large image, drawn at its device's height and sharp
     * at 100 % on a 2x screen, shown close up instead of its live page; `null` for any other.
     */
    stillUrl: z.string().nullable(),
    /** When its image was drawn: the still changes with it. */
    imageAt: z.iso.datetime().nullable(),
    /**
     * The width its image was drawn at, `null` with none: an image of another width is never
     * stretched, the screen waits for its own, drawn after a resize.
     */
    imageW: z.number().nullable(),
    /** When its file was last written. */
    writtenAt: z.iso.datetime(),
    /**
     * What its frame shows: raised by a write of its file and of a part it includes, never by a move,
     * and in its `url`'s `?v=`. The live frame reloads when it changes.
     */
    version: z.int().positive(),
    /** Its last write was an agent's (BRD-07). */
    writtenByAgent: z.boolean(),
    /** Its `If-Match` for a rename (`PATCH /api/v1/screens/{id}`). */
    revision: z.int().positive(),
  })
  .meta({ id: "ScreenPlaceDTO" });
export type ScreenPlaceDTO = z.infer<typeof screenPlaceSchema>;

export const pageSchema = z
  .object({
    id: z.uuid(),
    boardId: z.uuid(),
    name: z.string(),
    position: z.int().nonnegative(),
    /** Its live zones, sections and objects; what an archived zone or section holds is left out. */
    nodes: z.array(boardNodeSchema),
    screens: z.array(screenPlaceSchema),
    /**
     * Its far view past its one picture: the tiles drawn of it as it stands, each by its name
     * (`farTileName`) with the drawing it is served at, under `tiles`, their signed address. A
     * screen that names a place in the one picture (`far`) is cut from them where every tile it
     * lies on is listed. `null` while the page has no far view.
     */
    far: z.object({ tiles: z.string(), drawn: z.record(z.string(), z.number()) }).nullable(),
    revision: z.int().positive(),
  })
  .meta({ id: "PageDTO" });
export type PageDTO = z.infer<typeof pageSchema>;

/** A page as the tabs list it. */
export const pageTabSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    position: z.int().nonnegative(),
    revision: z.int().positive(),
  })
  .meta({ id: "PageTabDTO" });
export type PageTabDTO = z.infer<typeof pageTabSchema>;

export const boardSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    pages: z.array(pageTabSchema),
    /** The page open: the one asked for, else the first (BRD-01). */
    page: pageSchema,
    myAccess: z.enum(SHARE_ACCESS),
    /**
     * What its pages are drawn on, chosen by who may edit it and the same for everyone, whatever
     * theme each reads the product in (BRD-42); `null` for the page's own, a light one.
     */
    background: hexColorSchema.nullable(),
    /**
     * The agent's pass under way (AGT-09): who writes, and its last write. `null` with none, and
     * once its link wrote nothing for its idle minutes: it is over, and kept as a version when the
     * history is next read.
     */
    pass: z.object({ agent: z.string(), lastWriteAt: z.iso.datetime() }).nullable(),
    lastChangedAt: z.iso.datetime(),
    revision: z.int().positive(),
    /**
     * The seal of its project's files a screen may name (`PackageIndexDTO`): when it moves, a page
     * kept on the machine may name a file written since, and is laid from its address until the
     * index is read again.
     */
    filesSeal: z.string(),
    /**
     * What this answer says, sealed: its `ETag`. Sent back as `If-None-Match`, a board that still
     * reads so answers 304 with no body. It changes with anything the answer holds, its screens'
     * signed addresses among them, which a new window signs again every half hour.
     */
    seal: z.string(),
  })
  .meta({ id: "BoardDTO" });
export type BoardDTO = z.infer<typeof boardSchema>;

/** How a page's prototype goes, beside its screens. */
export const prototypeSchema = z
  .object({
    /** The screen it starts at, chosen by who may edit (PRO-12); `null` for the page's first. */
    startId: z.uuid().nullable(),
    /**
     * Each screen of the page a screen's links open (PRO-11), read in its file and its parts': a link
     * a script makes is not in it, nor one of a file written before links were read, until the
     * cleanup has read it.
     */
    links: z.array(z.object({ from: z.uuid(), to: z.uuid() })),
    /** Each link, read so, to a screen the board does not hold, by the name its file would have (BRD-66). */
    broken: z.array(z.object({ from: z.uuid(), path: z.string() })),
    /** The states a screen may be shown in beside the one it is laid in, of each that has some (PRO-23). */
    states: z.array(z.object({ id: z.uuid(), names: z.array(z.string()) })),
  })
  .meta({ id: "PrototypeDTO" });
export type PrototypeDTO = z.infer<typeof prototypeSchema>;

/** A path of the prototype: what one zone or section holds itself, played in this order. */
export const playFlowSchema = z
  .object({
    /** The zone or the section; `null` for the screens that lie on the page itself. */
    id: z.uuid().nullable(),
    name: z.string(),
    /** The name of the zone or the section that holds it. */
    within: z.string().nullable(),
    screens: z.array(z.uuid()),
  })
  .meta({ id: "PlayFlowDTO" });
export type PlayFlowDTO = z.infer<typeof playFlowSchema>;

/**
 * A board as its public link shows it (BRD-41): its name, its tabs and the page open, nothing of
 * its organization, its project, its people or the reader's access, who has none but to look.
 */
export const publicBoardSchema = z
  .object({
    name: z.string(),
    pages: z.array(pageTabSchema),
    page: pageSchema,
    prototype: prototypeSchema,
    /** The open page's paths, as the prototype offers them. */
    flows: z.array(playFlowSchema),
    background: hexColorSchema.nullable(),
  })
  .meta({ id: "PublicBoardDTO" });
export type PublicBoardDTO = z.infer<typeof publicBoardSchema>;

/** A node of a card's preview, in the preview's own frame: its top left at the content's (PRJ-08). */
export const previewNodeSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(NODE_KINDS),
    depth: z.int().min(0).max(BOARD_LIMITS.maxDepth),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    color: hexColorSchema.nullable(),
  })
  .meta({ id: "BoardPreviewNodeDTO" });

/**
 * A board's public link (BRD-41): the token of the address anyone reads the board at, signed out;
 * `null` while the board is private, as every board is until its link is made.
 */
export const publicLinkSchema = z
  .object({ token: z.string().nullable() })
  .meta({ id: "BoardPublicLinkDTO" });
export type PublicLinkDTO = z.infer<typeof publicLinkSchema>;

/** A board as a project's home lists it (PRJ-08). */
/** A board a search of the organization found: its name, and the project it is filed under (BRD-45). */
export const boardFoundSchema = z
  .object({ id: z.uuid(), name: z.string(), projectId: z.uuid() })
  .meta({ id: "BoardFoundDTO" });
export type BoardFoundDTO = z.infer<typeof boardFoundSchema>;

export const boardCardSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    figures: z.object({
      pages: z.int().nonnegative(),
      screens: z.int().nonnegative(),
      /** The people on it: the members, and the guests its project or it is shared with. */
      people: z.int().nonnegative(),
    }),
    lastChangedAt: z.iso.datetime(),
    myAccess: z.enum(SHARE_ACCESS),
    /**
     * Its first page's live zones, sections and objects, the first `BOARD_LIMITS.previewNodes` by
     * depth, and the size of their bounds; `0` by `0` for an empty page. Each zone's tint is the web's,
     * from its id. Its screens are `screens`' to add.
     */
    preview: z.object({
      w: z.number().nonnegative(),
      h: z.number().nonnegative(),
      nodes: z.array(previewNodeSchema),
    }),
    /** Its preview drawn from its first page and its screens' images, signed; `null` while none (PRJ-08). */
    previewUrl: z.string().nullable(),
    /**
     * The screens it was last written in, `BOARD_LIMITS.covers` at most, each its image, signed, and
     * its size (PRJ-08). Absent from an API of before it.
     */
    covers: z
      .array(z.object({ url: z.string(), w: z.number().positive(), h: z.number().positive() }))
      .optional(),
    revision: z.int().positive(),
  })
  .meta({ id: "BoardCardDTO" });
export type BoardCardDTO = z.infer<typeof boardCardSchema>;

/** BRD-49: a board of any project, as the recent boards list it, with its project's name. */
export const recentBoardSchema = boardCardSchema
  .extend({ projectId: z.uuid(), projectName: z.string() })
  .meta({ id: "RecentBoardDTO" });
export type RecentBoardDTO = z.infer<typeof recentBoardSchema>;

/** What a batch did: the page's revision after it, and the changes it passed over (BRD-10). */
export const pageChangesResultSchema = z
  .object({
    revision: z.int().positive(),
    applied: z.int().nonnegative(),
    /**
     * The changes passed over, by the node or screen they name, and why: never a refusal. With
     * `changed` alone, the facet another wrote since the change's base.
     */
    skipped: z.array(
      z.object({
        id: z.uuid(),
        reason: z.enum(SKIP_REASONS),
        facet: z.enum(FACET_KINDS).optional(),
      }),
    ),
  })
  .meta({ id: "PageChangesResultDTO" });
export type PageChangesResultDTO = z.infer<typeof pageChangesResultSchema>;

/** What went to another page (BRD-72): what it holds counted with each thing sent. */
export const sentThingsSchema = z
  .object({
    /** The revision of the page they left. */
    revision: z.int().positive(),
    /** The revision of the page they are on, which knows the place of each. */
    landedRevision: z.int().positive(),
    sections: z.int().nonnegative(),
    drawings: z.int().nonnegative(),
    screens: z.int().nonnegative(),
    /** The screen sent that the prototype of the page they left started at. */
    started: z.uuid().nullable(),
  })
  .meta({ id: "SentThingsDTO" });
export type SentThingsDTO = z.infer<typeof sentThingsSchema>;

/** A screen as the prototype plays it, its address signed and short-lived. */
export const playScreenSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    path: z.string(),
    w: z.number(),
    /** Its content's height, measured when drawn. */
    h: z.number(),
    /** Its device frame's height: it plays in `w` × `frameH`, its page scrolling inside. */
    frameH: z.number(),
    url: z.string(),
    imageUrl: z.string().nullable(),
    /** What moves in its first viewport (`ScreenPlaceDTO`). */
    clipUrl: z.string().nullable(),
    /** Its content's version: a new one alone reloads its frame, not a new address. */
    version: z.int().positive(),
  })
  .meta({ id: "PlayScreenDTO" });
export type PlayScreenDTO = z.infer<typeof playScreenSchema>;

/** A page's screens in the board's order (PRO-01, PRO-03). */
export const playSchema = z
  .object({
    boardId: z.uuid(),
    pageId: z.uuid(),
    screens: z.array(playScreenSchema),
    prototype: prototypeSchema,
    /** Its screens by zone and section, as the page is read: from its top, then from its left. */
    flows: z.array(playFlowSchema),
  })
  .meta({ id: "BoardPlayDTO" });
export type BoardPlayDTO = z.infer<typeof playSchema>;

/** A prototype of the board published at an address of its own (BRD-70), for who may share the board. */
export const publicationSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    /** What its address carries, `/p/<token>`. */
    token: z.string(),
    pageId: z.uuid(),
    pageName: z.string(),
    /** The section it shows alone; `null` for the whole page. */
    sectionId: z.uuid().nullable(),
    sectionName: z.string().nullable(),
    /** The screen it starts at; `null` for the page's own start. */
    startScreenId: z.uuid().nullable(),
    device: z.enum(PUBLICATION_DEVICES),
    /** `false` while its page or its section waits in the archives: its address opens nothing. */
    open: z.boolean(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "PublicationDTO" });
export type PublicationDTO = z.infer<typeof publicationSchema>;

/**
 * A published prototype as its address shows it (BRD-71): nothing of the board around it, nor of its
 * organization, its project and its people. The start and the links name its own screens alone.
 */
export const publicPrototypeSchema = z
  .object({
    name: z.string(),
    device: z.enum(PUBLICATION_DEVICES),
    screens: z.array(playScreenSchema),
    prototype: prototypeSchema,
    flows: z.array(playFlowSchema),
  })
  .meta({ id: "PublicPrototypeDTO" });
export type PublicPrototypeDTO = z.infer<typeof publicPrototypeSchema>;
