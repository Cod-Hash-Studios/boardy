import { z } from "zod";
import { openEnum } from "../../open-enum";
import { boardNodeSchema, held, playScreenSchema } from "../boards/dto";
import { VERSION_KINDS, VERSION_SCREEN_STATES } from "./enums";

/** A state the board went through (HIS-01), without what it held. */
export const versionSchema = z
  .object({
    id: z.uuid(),
    boardId: z.uuid(),
    kind: openEnum(VERSION_KINDS),
    /** A named version's name, or what was delivered (`null` for the board); `null` for the others. */
    name: z.string().nullable(),
    /** Who it is from; a person whose account is gone leaves `name` null. */
    madeBy: z.object({ id: z.uuid().nullable(), name: z.string().nullable() }),
    /** The agent link whose pass it closes, by its name; `null` for a person's own. */
    agent: z.string().nullable(),
    /** Screens written, added or removed since the version before it. */
    screensChanged: z.int().nonnegative(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "VersionDTO" });
export type VersionDTO = z.infer<typeof versionSchema>;

/**
 * A screen as a version held it (HIS-02): where it stood, and what became of it. One still the same
 * is shown as the board shows it now; one changed or gone has nothing to show but its frame.
 */
export const versionScreenSchema = z
  .object({
    id: z.uuid(),
    parentId: z.uuid().nullable(),
    ...held,
    title: z.string(),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    state: z.enum(VERSION_SCREEN_STATES),
    url: z.string().nullable(),
    imageUrl: z.string().nullable(),
    imageW: z.number().nullable(),
  })
  .meta({ id: "VersionScreenDTO" });
export type VersionScreenDTO = z.infer<typeof versionScreenSchema>;

/** A version looked at (HIS-02): its tabs, and the page open as it was, read-only. */
export const versionDetailSchema = versionSchema
  .extend({
    pages: z.array(z.object({ id: z.uuid(), name: z.string() })),
    page: z.object({
      id: z.uuid(),
      name: z.string(),
      nodes: z.array(boardNodeSchema),
      screens: z.array(versionScreenSchema),
    }),
  })
  .meta({ id: "VersionDetailDTO" });
export type VersionDetailDTO = z.infer<typeof versionDetailSchema>;

/** A version as one screen went through it (HIS-09), to be looked at or played as it was then. */
export const screenVersionSchema = versionSchema
  .extend({
    /**
     * Whether the screen's file is another than in the version before; false where none is kept to
     * say so. A part it shows, changed alone, is not in it.
     */
    changed: z.boolean(),
    /** As it was then; its image is `null` once its file is another. `null` where it was not there. */
    screen: playScreenSchema.nullable(),
  })
  .meta({ id: "ScreenVersionDTO" });
export type ScreenVersionDTO = z.infer<typeof screenVersionSchema>;

/** A restore done (HIS-04): the version that keeps what it replaced. */
export const restoredSchema = z.object({ kept: versionSchema }).meta({ id: "RestoredDTO" });
export type RestoredDTO = z.infer<typeof restoredSchema>;
