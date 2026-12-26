import { z } from "zod";
import { hexColorSchema } from "../projects/dto";
import { SCREEN_LIMITS } from "../screens/limits";
import { boardObjectSchema, held } from "./dto";
import { type Facet, PUBLICATION_DEVICES } from "./enums";
import { BOARD_LIMITS } from "./limits";

const boardNameSchema = z.string().trim().min(BOARD_LIMITS.nameMin).max(BOARD_LIMITS.name);
const pageNameSchema = z.string().trim().min(1).max(BOARD_LIMITS.pageName);
const nodeNameSchema = z.string().trim().max(BOARD_LIMITS.nodeName);
const coordinate = z.number();
/** A node's own colour, or `null` for the page's default. */
const nodeColor = hexColorSchema.nullable();
const size = z.number().nonnegative();
/** A screen's size, bounded as its write bounds it (`SCREEN_LIMITS`). */
const screenSize = z.number().min(SCREEN_LIMITS.minSize).max(SCREEN_LIMITS.maxSize);
/**
 * The page revision through which the sender knows what this change writes (`docs/features/boards/
 * board.md`, BRD-29 to BRD-34): another batch having written it since, the change is skipped
 * `changed`. Absent, from a tab of the build before: applied, the last write winning.
 */
const base = z.int().nonnegative().optional();
/** A remove writes both facets: a base for each, so my own move never sets my delete aside. */
const facetsBase = z
  .object({ place: z.int().nonnegative(), look: z.int().nonnegative() })
  .optional();

/**
 * What a `hold` writes of a thing's groups, lock and layer (BRD-52): each absent is left as it is,
 * `null` takes it away.
 */
const hold = {
  group: held.group.unwrap().nullable().optional(),
  locked: held.locked.unwrap().nullable().optional(),
  layer: held.layer.unwrap().nullable().optional(),
};
export type Hold = z.infer<z.ZodObject<typeof hold>>;

export const createBoardSchema = z.object({ name: boardNameSchema });
export type CreateBoardInput = z.infer<typeof createBoardSchema>;

/**
 * A board's name, its background, or both: each absent is left as it is. A background of `null`
 * gives the board the page's own back (BRD-42).
 */
export const updateBoardSchema = z
  .object({ name: boardNameSchema.optional(), background: hexColorSchema.nullable().optional() })
  .refine((input) => input.name !== undefined || input.background !== undefined, {
    message: "Change the name or the background",
  });
export type UpdateBoardInput = z.infer<typeof updateBoardSchema>;

/** `?q=`: the boards whose name holds each word (PRJ-05). */
/** `?q=`: the words a board's name holds, whatever its project. */
export const searchBoardsQuerySchema = z.object({
  q: z.string().trim().min(1).max(BOARD_LIMITS.name),
});

export const listBoardsQuerySchema = z.object({
  q: z.string().trim().max(BOARD_LIMITS.name).optional(),
});

/** `?page=`: the page open, else the first. */
export const boardQuerySchema = z.object({ page: z.uuid().optional() });

/** BRD-41: the public link made, or taken back. */
export const setPublicLinkSchema = z.object({ enabled: z.boolean() });

const publicToken = z.string().min(BOARD_LIMITS.publicTokenMin).max(BOARD_LIMITS.publicTokenMax);

/** A public link's token, as its address carries it, and `?page=`: the page open, else the first. */
export const publicBoardQuerySchema = z.object({ token: publicToken, page: z.uuid().optional() });

/** BRD-70: a page's prototype published, or that of one of its sections alone. */
export const createPublicationSchema = z.object({
  name: boardNameSchema,
  pageId: z.uuid(),
  sectionId: z.uuid().nullable().default(null),
  startScreenId: z.uuid().nullable().default(null),
  device: z.enum(PUBLICATION_DEVICES).default("auto"),
});
export type CreatePublicationInput = z.input<typeof createPublicationSchema>;
export type CreatePublication = z.output<typeof createPublicationSchema>;

/** What it shows is never changed: whoever holds its address was given that and nothing else. */
export const updatePublicationSchema = z
  .object({
    name: boardNameSchema,
    startScreenId: z.uuid().nullable(),
    device: z.enum(PUBLICATION_DEVICES),
  })
  .partial()
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: "Change the name, the start or the format",
  });
export type UpdatePublicationInput = z.infer<typeof updatePublicationSchema>;

/** A published prototype's token, as its address carries it. */
export const publicPrototypeQuerySchema = z.object({ token: publicToken });

export const createPageSchema = z.object({
  name: pageNameSchema,
  /** Where it goes among the tabs; past the last, at the end. */
  position: z.int().nonnegative(),
});
export type CreatePageInput = z.infer<typeof createPageSchema>;

export const updatePageSchema = z
  .object({ name: pageNameSchema.optional(), position: z.int().nonnegative().optional() })
  .refine((input) => input.name !== undefined || input.position !== undefined, {
    message: "Change the name or the position",
  });
export type UpdatePageInput = z.infer<typeof updatePageSchema>;

/**
 * A change of a zone, a section or an object. Its place is in the page's coordinates; a zone or a
 * section moved takes what it holds with it (BRD-04). `create` names the node by an id the client
 * makes, so a later change of the same batch can name it.
 */
const createNodeSchema = z.discriminatedUnion("kind", [
  z.object({
    op: z.literal("create"),
    id: z.uuid(),
    kind: z.enum(["zone", "section"]),
    parentId: z.uuid().nullable().default(null),
    name: nodeNameSchema.default(""),
    ...held,
    color: nodeColor.optional(),
    x: coordinate,
    y: coordinate,
    w: size,
    h: size,
  }),
  z.object({
    op: z.literal("create"),
    id: z.uuid(),
    kind: z.literal("object"),
    /** The zone or section it is drawn in; absent, the page itself. */
    parentId: z.uuid().nullable().optional(),
    object: boardObjectSchema,
    color: nodeColor.optional(),
    x: coordinate,
    y: coordinate,
    w: size,
    h: size,
  }),
]);

export const nodeChangeSchema = z.discriminatedUnion("op", [
  createNodeSchema,
  z.object({
    op: z.literal("move"),
    id: z.uuid(),
    x: coordinate,
    y: coordinate,
    base,
  }),
  z.object({
    op: z.literal("resize"),
    id: z.uuid(),
    x: coordinate,
    y: coordinate,
    w: size,
    h: size,
    base,
  }),
  z.object({ op: z.literal("rename"), id: z.uuid(), name: nodeNameSchema, base }),
  /** Its own colour chosen, or given back for the page's default. */
  z.object({ op: z.literal("recolor"), id: z.uuid(), color: nodeColor, base }),
  /**
   * An object's drawing changed: an arrow's points, a note's text. With `format`, the object is
   * written as sent; without it, from an editor that does not know them, the fields of decision 0036
   * it leaves out stay as they are stored. A line's pressures stay either way.
   */
  z.object({
    op: z.literal("redraw"),
    id: z.uuid(),
    object: boardObjectSchema,
    format: z.literal(2).optional(),
    base,
  }),
  /** Its groups, its lock, its layer: a zone's, a section's or an object's (BRD-52). */
  z.object({ op: z.literal("hold"), id: z.uuid(), ...hold, base }),
  /**
   * A section or an object dropped into a zone or a section, or onto the page itself (`null`), at its
   * new place (BRD-03, BRD-04).
   */
  z.object({
    op: z.literal("reparent"),
    id: z.uuid(),
    parentId: z.uuid().nullable(),
    x: coordinate,
    y: coordinate,
    base,
  }),
  /**
   * An object deleted for good (it comes back through the history); a zone or a section archived.
   * With `release`, the undo of a container drawn around things: a zone first releases its screens,
   * its sections and its objects to the page, a section its own to its parent, each at its place;
   * then it is archived.
   */
  z.object({
    op: z.literal("remove"),
    id: z.uuid(),
    release: z.literal(true).optional(),
    base: facetsBase,
  }),
  /**
   * The undo of the caller's own deletion of a zone or a section: back from the archives with what it
   * held, applied before the batch's other changes. Skipped `gone` when no entry of the caller's
   * waits, `held` when what holds it waits archived, `bounds` past the organization's bounds.
   */
  z.object({ op: z.literal("restore"), id: z.uuid() }),
]);
export type NodeChange = z.infer<typeof nodeChangeSchema>;

/** A screen moved, or dropped into a zone or a section (BRD-04), handed to `screens`. */
export const screenChangeSchema = z.discriminatedUnion("op", [
  /** Its groups, its lock, its layer, as a `hold` writes a section's. */
  z.object({ op: z.literal("holdScreen"), id: z.uuid(), ...hold, base }),
  z.object({ op: z.literal("moveScreen"), id: z.uuid(), x: coordinate, y: coordinate, base }),
  z.object({
    op: z.literal("reparentScreen"),
    id: z.uuid(),
    parentId: z.uuid().nullable(),
    x: coordinate,
    y: coordinate,
    base,
  }),
  /**
   * A screen resized by its width (BRD-04, BRD-05): its place and its width. Its `h` is kept as the
   * page holds it, whatever is sent: a screen's height is its content's, measured when drawn.
   */
  z.object({
    op: z.literal("resizeScreen"),
    id: z.uuid(),
    x: coordinate,
    y: coordinate,
    w: screenSize,
    h: screenSize,
    base,
  }),
]);
export type ScreenChange = z.infer<typeof screenChangeSchema>;

/**
 * The facets each op writes, judged against its `base`: an op missing here fails the typecheck, so none is added that writes blind. `create`
 * expects nothing, its id new; `restore` names an archived id, which `gone` or `exists` answer.
 */
export const FACETS: Readonly<
  Record<Exclude<NodeChange["op"] | ScreenChange["op"], "create" | "restore">, readonly Facet[]>
> = {
  move: ["place"],
  resize: ["place"],
  reparent: ["place"],
  rename: ["look"],
  recolor: ["look"],
  redraw: ["look"],
  hold: ["look"],
  remove: ["place", "look"],
  moveScreen: ["place"],
  reparentScreen: ["place"],
  resizeScreen: ["place"],
  /** The one facet a screen has. */
  holdScreen: ["place"],
};

export const pageChangesSchema = z.object({
  changes: z
    .array(z.union([nodeChangeSchema, screenChangeSchema]))
    .min(1)
    .max(BOARD_LIMITS.changesPerBatch),
  /**
   * Each zone or section the batch moves takes the drawings lying entirely inside it as the batch
   * found the page, but those the batch places itself. Absent, as the board's own gestures send it,
   * they stay.
   */
  drawings: z.literal(true).optional(),
});
export type PageChangesInput = z.input<typeof pageChangesSchema>;
export type PageChanges = z.output<typeof pageChangesSchema>;

/**
 * Things of a page sent to another page of its board (BRD-72), each a zone, a section, a drawing or a
 * screen by its id, with all it holds: all of them go, or none does.
 */
export const sendThingsSchema = z.object({
  toPageId: z.uuid(),
  things: z
    .array(
      z.object({
        id: z.uuid(),
        /** The zone or section of the landing page that takes it; `null`, the page itself. */
        parentId: z.uuid().nullable().default(null),
        /** Where it lands; absent, where it stands. */
        x: coordinate.optional(),
        y: coordinate.optional(),
      }),
    )
    .min(1)
    .max(BOARD_LIMITS.changesPerBatch),
  /** Each zone or section sent takes the drawings nothing holds that lie entirely inside it. */
  drawings: z.literal(true).optional(),
  /**
   * The revision of the page they leave through which the sender knows their places: one placed by
   * another since, and none goes. Absent, they go as they stand.
   */
  base,
  /** One of the screens sent, which the landing page's prototype starts at when it has no start. */
  starts: z.uuid().optional(),
});
export type SendThingsInput = z.input<typeof sendThingsSchema>;
export type SendThings = z.output<typeof sendThingsSchema>;

export const playQuerySchema = z.object({ page: z.uuid().optional() });
