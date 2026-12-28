import {
  ARROW_ROUTES,
  angle,
  type BoardObject,
  boardObjectSchema,
  held,
  label,
  marks,
  type PageDTO,
  TEXT_ALIGNS,
  TEXT_FONTS,
  TEXT_SIZES,
} from "@app/types/modules/boards/dto";
import { pageChangesSchema } from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { marksAfter } from "@app/types/modules/boards/marks";
import type { BoardFileDTO } from "@app/types/modules/screens/dto";
import type { BoardFileInput } from "@app/types/modules/screens/inputs";
import { z } from "zod";
import { AppError } from "../common/errors";
import type { Drawer } from "../modules/screens";
import { Names, sectionOn, sectionsOf } from "./names";
import { refusedArguments } from "./protocol";
import { counted } from "./said";
import {
  type Asked,
  board,
  changesSent,
  nameOrId,
  sendChanges,
  ToolRefusal,
  text,
  tool,
} from "./tool";

/** What an agent draws on a page beside its screens: texts, shapes, arrows and placed images. */

/** An image's longest side when no width is asked, as one placed by hand takes. */
const IMAGE_SIDE = 640;
/** What stands for a video until it plays: a grey PNG, its first frame being read by no server of ours. */
const POSTER =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAAAAAAeQfPuAAAAD0lEQVR4nGOwQgMMg0QAAMDwIKHm0580AAAAAElFTkSuQmCC";

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour is "#rrggbb"');
/** The board's own size, which an object says by naming none. */
const DEFAULT_SIZE = 20;
const as = z.string().min(1).max(60).optional();
const lineLook = {
  color: color.optional(),
  width: z.literal([2, 4]).optional(),
  dash: z.enum(["dashed", "dotted"]).optional(),
};
/** Said once, by the shape: an arrow's mean the same. */
const saidLineLook = {
  ...lineLook,
  color: lineLook.color.describe("Its line's; the page's default without."),
  width: lineLook.width.describe("Bold (2) or extra bold (4); thin without."),
};
const size = z.literal([DEFAULT_SIZE, ...TEXT_SIZES]).optional();
const font = z.enum([...TEXT_FONTS, "plain"]).optional();
const align = z.enum(TEXT_ALIGNS).optional();
const tail = z.enum(["arrow"]).optional();
const route = z.enum(ARROW_ROUTES).optional();
/** What every drawing takes beside its own (BRD-52). */
const kept = { into: nameOrId.optional(), ...held };
const end = z.union([z.string().min(1).max(200), z.object({ x: z.number(), y: z.number() })], {
  error: "a screen's path, an id, a name given by `as`, or a point {x, y}",
});
const drawing = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    as,
    text: z.string().min(1).max(BOARD_LIMITS.noteText),
    x: z.number(),
    y: z.number(),
    size: size.describe("20 without."),
    font: font.describe("hand without."),
    color: color.optional(),
    marks,
    angle,
    ...kept,
  }),
  z.object({
    kind: z.literal("shape"),
    as,
    shape: z.enum(["rectangle", "ellipse", "diamond"]),
    x: z.number(),
    y: z.number(),
    w: z.number().positive(),
    h: z.number().positive(),
    fill: color.optional().describe("What fills it; nothing without."),
    round: z.boolean().optional().describe("Rounded corners."),
    text: z.string().max(BOARD_LIMITS.noteText).optional().describe("Its words, inside it."),
    size,
    font,
    align: align.describe("center without."),
    marks,
    angle,
    ...saidLineLook,
    ...kept,
  }),
  z.object({
    kind: z.literal("arrow"),
    as,
    from: end.describe("A screen's path, an id, an `as` of this call, or a point; `to` too."),
    to: end,
    head: z
      .enum(["arrow", "none"])
      .optional()
      .describe("none for a plain line; an arrow's head without."),
    tail,
    route: route.describe("Straight without."),
    label: label.describe("Its words, `at` a part of its way, 0 to 1."),
    ...lineLook,
    ...kept,
  }),
  z.object({
    kind: z.literal("image"),
    as,
    asset: z
      .string()
      .min(1)
      .max(200)
      .describe('An uploaded image or video, as "assets/hero.png"; no SVG.'),
    x: z.number(),
    y: z.number(),
    w: z.number().positive().optional().describe("640 at most without."),
    h: z.number().positive().optional().describe("In proportion without; a video needs both."),
    angle,
    ...kept,
  }),
]);

/** What an edit writes of each kind, its colour and `KEPT` apart. */
const EDITED = {
  note: ["text", "size", "font", "marks", "angle"],
  shape: ["text", "size", "font", "align", "marks", "angle", "fill"],
  arrow: ["tail", "route", "label"],
  image: ["angle"],
  draw: [],
} as const satisfies Record<BoardObject["kind"], readonly string[]>;
const KEPT = ["group", "locked", "layer"] as const;
const SAID = {
  note: "a text",
  shape: "a shape",
  arrow: "an arrow",
  image: "an image",
  draw: "a line",
};

const edited = z.object({
  id: z.uuid().describe("An object's id, as outline lists it."),
  color: color.optional().describe("Its new colour."),
  fill: color.optional(),
  text: z.string().min(1).max(BOARD_LIMITS.noteText).optional(),
  size,
  font,
  align,
  marks,
  angle,
  tail,
  route,
  label,
  ...held,
  drop: z
    .array(z.enum([...EDITED.shape, ...EDITED.arrow, ...KEPT]))
    .optional()
    .describe("Fields to take away."),
});

/** Fields as the page stores them: its defaults are said by naming none. */
function stored(fields: { size?: number; font?: string; fill?: string }) {
  return {
    ...fields,
    ...(fields.size === DEFAULT_SIZE ? { size: undefined } : {}),
    ...(fields.font === "plain" ? { font: undefined } : {}),
    ...(fields.fill ? { fill: lower(fields.fill) } : {}),
  };
}

/** An object once an edit is applied: every field it held is kept, its marks moved with its words. */
function editedObject(object: BoardObject, edit: z.infer<typeof edited>, from: string) {
  const { id: _id, color: _color, drop = [], ...fields } = edit;
  const takes: readonly string[] = [...EDITED[object.kind], ...KEPT];
  for (const name of [...Object.keys(fields), ...drop])
    if (!takes.includes(name))
      throw new ToolRefusal(
        `${from}.${name}: ${SAID[object.kind]} has none; it takes ${takes.join(", ")}.`,
      );
  const words = "text" in object ? (object.text ?? "") : "";
  const moved =
    fields.text !== undefined && !fields.marks && "marks" in object
      ? marksAfter(words, fields.text, object.marks ?? [])
      : fields.marks;
  const next = boardObjectSchema.safeParse({
    ...object,
    ...stored(fields),
    ...(moved ? { marks: moved.length > 0 ? moved : undefined } : {}),
    ...Object.fromEntries(drop.map((name) => [name, undefined])),
  });
  if (next.success) return next.data;
  throw new ToolRefusal(
    next.error.issues
      .map((issue) => `${[from, ...issue.path].join(".")}: ${issue.message}`)
      .join("; "),
  );
}

type Box = { x: number; y: number; w: number; h: number };

const centreOf = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** Where the line from a box's centre towards a point leaves the box. */
function edgeOf(box: Box, toward: { x: number; y: number }) {
  const centre = centreOf(box);
  const dx = toward.x - centre.x;
  const dy = toward.y - centre.y;
  if (dx === 0 && dy === 0) return centre;
  const scale = Math.min(
    dx === 0 ? Number.POSITIVE_INFINITY : box.w / 2 / Math.abs(dx),
    dy === 0 ? Number.POSITIVE_INFINITY : box.h / 2 / Math.abs(dy),
  );
  return { x: centre.x + dx * scale, y: centre.y + dy * scale };
}

/** A text's box, as the board measures it near enough: a line's height and its longest line. */
export function textBox(text: string, size: number = DEFAULT_SIZE) {
  const lines = text.split("\n");
  return {
    w: Math.ceil(Math.max(...lines.map((line) => line.length)) * size * 0.6),
    h: Math.ceil(lines.length * size * 1.25),
  };
}

const lower = (value: string | undefined) => value?.toLowerCase();

/** What a placed asset is drawn by: its file on the board, its box as asked or in its proportions. */
async function placedAsset(
  one: Extract<z.infer<typeof drawing>, { kind: "image" }>,
  fileOf: (input: BoardFileInput) => Promise<BoardFileDTO>,
  from: string,
) {
  const file = await fileOf({ asset: one.asset.replace(/^assets\//, "") }).catch((error) => {
    if (error instanceof ToolRefusal) throw new ToolRefusal(`${from}.asset: ${error.message}`);
    throw error;
  });
  const { size } = file;
  const w =
    one.w ?? (size ? Math.min(size.w, (IMAGE_SIDE * size.w) / Math.max(size.w, size.h)) : 0);
  const h = one.h ?? (size ? (w * size.h) / size.w : 0);
  if (!w || !h)
    throw new ToolRefusal(`${from}: the size of ${one.asset} is not read: give \`w\` and \`h\`.`);
  const video = file.mediaType?.startsWith("video/");
  const image = video ? await fileOf({ mediaType: "image/png", data: POSTER }) : file;
  return {
    object: {
      kind: "image",
      fileKey: image.fileKey,
      ...(video ? { video: { fileKey: file.fileKey } } : {}),
    },
    box: { x: one.x, y: one.y, w: Math.round(w), h: Math.round(h) },
  };
}

/** What `add` becomes on a page as it was read: one change a drawing, its arrows' ends found. */
async function composed(
  add: readonly z.infer<typeof drawing>[],
  page: PageDTO,
  sent: (input: BoardFileInput) => Promise<BoardFileDTO>,
  idAt: (index: number) => string,
) {
  const asked: Asked[] = [];
  // Named before anything is built, so an arrow points at what comes after it in the call too.
  const adding = add.map((one, index) => ({ one, id: idAt(index) }));
  const byPath = new Map(page.screens.map((screen) => [screen.path, screen]));
  const nodes = new Map(page.nodes.map((node) => [node.id, node]));
  const named = new Map<string, Box & { id: string }>();
  // One file on the board for one named twice in the call.
  const files = new Map<string, Promise<BoardFileDTO>>();
  const fileOf = (json: BoardFileInput) => {
    const key = JSON.stringify(json);
    const made = files.get(key) ?? sent(json);
    files.set(key, made);
    return made;
  };
  const images = new Map<string, Awaited<ReturnType<typeof placedAsset>>>();
  for (const [index, { one, id }] of adding.entries()) {
    if (one.kind === "image") images.set(id, await placedAsset(one, fileOf, `add.${index}`));
    if (one.as === undefined) continue;
    if (named.has(one.as))
      throw new ToolRefusal(`add.${index}.as: "${one.as}" is given twice in this call.`);
    if (one.kind === "text")
      named.set(one.as, { id, x: one.x, y: one.y, ...textBox(one.text, one.size) });
    const placed = images.get(id);
    if (placed) named.set(one.as, { id, ...placed.box });
    if (one.kind === "shape") named.set(one.as, { id, x: one.x, y: one.y, w: one.w, h: one.h });
  }
  const endOf = (value: z.infer<typeof end>, from: string): { id: string | null; box: Box } => {
    if (typeof value !== "string") return { id: null, box: { ...value, w: 0, h: 0 } };
    const sections = sectionsOf(page).filter((one) => one.name === value);
    const found =
      named.get(value) ??
      byPath.get(value) ??
      nodes.get(value) ??
      (sections.length === 1 ? sections[0] : undefined);
    if (found) return { id: found.id, box: found };
    throw new ToolRefusal(
      `${from}: "${value}" is neither a screen's path, a section's own name nor an id on this page, nor an \`as\` of a text or a shape of this call: read outline again.`,
    );
  };
  for (const [index, { one, id }] of adding.entries()) {
    const from = `add.${index}`;
    const placed = images.get(id);
    const holding = { group: one.group, locked: one.locked, layer: one.layer };
    const parentId = one.into ? sectionOn(page, one.into, `${from}.into`) : undefined;
    const color = one.kind === "image" ? undefined : lower(one.color);
    const create = { op: "create", id, kind: "object", parentId, color };
    if (one.kind === "image") {
      const object = { ...placed?.object, angle: one.angle, ...holding };
      asked.push({ from, change: { ...create, object, ...placed?.box } });
      continue;
    }
    if (one.kind === "text") {
      asked.push({
        from,
        change: {
          ...create,
          // The hand-drawn face unless another is asked, as a person's text takes by default.
          object: {
            kind: "note",
            text: one.text,
            ...stored({ size: one.size, font: one.font ?? "hand" }),
            marks: one.marks,
            angle: one.angle,
            ...holding,
          },
          x: one.x,
          y: one.y,
          ...textBox(one.text, one.size),
        },
      });
      continue;
    }
    const look = {
      ...(one.width ? { width: one.width } : {}),
      ...(one.dash ? { dash: one.dash } : {}),
    };
    if (one.kind === "shape") {
      asked.push({
        from,
        change: {
          ...create,
          object: {
            kind: "shape",
            shape: one.shape,
            ...(one.round && one.shape !== "ellipse" ? { round: true } : {}),
            text: one.text,
            ...stored({
              fill: one.fill,
              size: one.size,
              font: one.font ?? (one.text ? "hand" : undefined),
            }),
            align: one.align,
            marks: one.marks,
            angle: one.angle,
            ...holding,
            ...look,
          },
          x: one.x,
          y: one.y,
          w: one.w,
          h: one.h,
        },
      });
      continue;
    }
    const tail = endOf(one.from, `${from}.from`);
    const head = endOf(one.to, `${from}.to`);
    const start = edgeOf(tail.box, centreOf(head.box));
    const stop = edgeOf(head.box, centreOf(tail.box));
    asked.push({
      from,
      change: {
        ...create,
        object: {
          kind: "arrow",
          points: [
            { x: 0, y: 0 },
            { x: stop.x - start.x, y: stop.y - start.y },
          ],
          fromId: tail.id,
          toId: head.id,
          ...(one.head === "none" ? { head: "none" } : {}),
          tail: one.tail,
          route: one.route,
          label: one.label,
          ...holding,
          ...look,
        },
        x: start.x,
        y: start.y,
        w: Math.abs(stop.x - start.x),
        h: Math.abs(stop.y - start.y),
      },
    });
  }
  return { adding, asked };
}

const drawn = z.object({ add: z.array(drawing) });

/** A file of drawings sent with a folder, composed as `draw` composes its `add`. */
export const drawFile: Drawer = async ({ add, page, idAt, fileOf, apply }) => {
  const parsed = drawn.safeParse({ add });
  if (!parsed.success)
    throw new AppError(refusedArguments(parsed.error.issues, { add }), "VALIDATION_ERROR");
  try {
    const { asked } = await composed(
      parsed.data.add,
      page,
      (input) =>
        fileOf(input).catch((error) => {
          // A refusal is named by the drawing that asked for the file; a 429 stays one, retried.
          if (error instanceof AppError && error.statusCode < 500 && error.statusCode !== 429)
            throw new ToolRefusal(error.message);
          throw error;
        }),
      idAt,
    );
    return await changesSent(asked, async (changes) => {
      const batch = pageChangesSchema.safeParse({ changes });
      if (batch.success) return apply(batch.data.changes);
      const issues = batch.error.issues.map((issue) => ({
        pointer: `/${issue.path.join("/")}`,
        message: issue.message,
      }));
      throw new ToolRefusal("it is refused", { issues });
    });
  } catch (error) {
    if (error instanceof ToolRefusal) throw new AppError(error.message, "VALIDATION_ERROR");
    throw error;
  }
};

export const draw = tool({
  name: "draw",
  title: "Draw on a page",
  description:
    "One batch on a page, beside its screens: texts, shapes (rectangle, ellipse, diamond, filled or not), uploaded images and videos, and arrows between screens, sections, objects or points; or what is drawn changed, or drawings removed. `as` names a drawing for an arrow of the same call; `into` puts it in a section, which then carries it. Read outline first for the places, with `detail` objects for the ids of what is drawn. Notes, cards and maps of a board are drawn here, never written as screens. Styled words, an angle, groups, a lock, a layer, a field taken away: guide, topic drawings.",
  needs: "arrange",
  rare: ["marks", "angle", "tail", "group", "locked", "layer", "drop"],
  input: z.object({
    board: board.optional().describe("The page's board, when `page` is a name."),
    page: nameOrId.describe("The page, by name or id."),
    add: z.array(drawing).max(200).optional().describe("What to draw."),
    edit: z.array(edited).max(200).optional().describe("What drawn to change."),
    remove: z
      .array(z.uuid())
      .max(200)
      .optional()
      .describe("Objects' ids; asks for the delete capability."),
  }),
  run: async (input, api) => {
    const pageId = await new Names(api, input.board).page(input.page);
    const page = await api.get<PageDTO>(`/api/v1/pages/${pageId}`);
    const nodes = new Map(page.nodes.map((node) => [node.id, node]));
    const { adding, asked } = await composed(
      input.add ?? [],
      page,
      (json) => api.send<BoardFileDTO>("POST", `/api/v1/boards/${page.boardId}/files`, json),
      () => crypto.randomUUID(),
    );
    for (const [index, one] of (input.edit ?? []).entries()) {
      const from = `edit.${index}`;
      const node = nodes.get(one.id);
      if (!node?.object) {
        throw new ToolRefusal(
          `${from}.id: ${one.id} is no object drawn on this page: read outline again.`,
        );
      }
      if (Object.keys(one).some((name) => name !== "id" && name !== "color")) {
        const object = editedObject(node.object, one, from);
        // Another edit of it in this call starts from this one.
        nodes.set(node.id, { ...node, object });
        // `format: 2`: every field it holds is written back, as it was at the page's read.
        const change = { op: "redraw", id: node.id, object, format: 2, base: page.revision };
        asked.push({ from, change });
      }
      if (one.color !== undefined)
        asked.push({ from, change: { op: "recolor", id: node.id, color: lower(one.color) } });
    }
    for (const [index, id] of (input.remove ?? []).entries()) {
      // A section's id would archive it with all it holds: this tool takes away drawings alone.
      if (!nodes.get(id)?.object)
        throw new ToolRefusal(
          `remove.${index}: ${id} is no object drawn on this page: read outline again.`,
        );
      asked.push({ from: `remove.${index}`, change: { op: "remove", id } });
    }
    if (asked.length === 0) throw new ToolRefusal("Nothing to draw: give at least one change.");
    const { aside, notes } = await sendChanges(api, pageId, asked);
    const made = adding.filter(({ id }) => !aside.has(id));
    const count = (kind: string) => {
      const many = made.filter(({ one }) => one.kind === kind).length;
      return many ? [counted(many, kind)] : [];
    };
    const drawn = ["text", "shape", "image", "arrow"].flatMap(count);
    const names = made.flatMap(({ one, id }) => (one.as ? [`${one.as} (object: ${id})`] : []));
    const changed = new Set((input.edit ?? []).map((one) => one.id).filter((id) => !aside.has(id)));
    const removed = new Set((input.remove ?? []).filter((id) => !aside.has(id)));
    return [
      text(
        [
          drawn.length ? `Drawn: ${drawn.join(", ")}.` : "",
          changed.size ? `Changed: ${counted(changed.size, "object")}.` : "",
          removed.size
            ? `Removed: ${counted(removed.size, "object")}; a person brings ${removed.size === 1 ? "it" : "them"} back through the board's history.`
            : "",
          names.length ? `Named: ${names.join(", ")}.` : "",
          notes,
        ]
          .filter(Boolean)
          .join("\n"),
      ),
    ];
  },
});
