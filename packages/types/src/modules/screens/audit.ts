import { z } from "zod";
import type { OrganizationAct } from "../../permissions";
import { EXPORT_KINDS } from "./enums";

export const SCREENS_AUDIT_TARGETS = [
  "screen",
  "part",
  "variables",
  "asset",
  "file",
  "export",
  "preview",
] as const;

export const SCREENS_AUDIT_METADATA = {
  /** Written whole, by an agent (BRD-07) or by a person. */
  "screen.written": z.object({ path: z.string(), created: z.boolean(), bytes: z.int() }),
  "screen.renamed": z.object({ from: z.string(), to: z.string() }),
  /** Its page's prototype starts at it, or no longer (PRO-12). */
  "screen.start_chosen": z.object({ path: z.string(), starts: z.boolean() }),
  "screen.archived": z.object({ title: z.string(), path: z.string() }),
  /** Every screen that includes it changed with it. */
  "part.written": z.object({ path: z.string(), usedBy: z.int() }),
  "variables.written": z.object({ bytes: z.int() }),
  "asset.written": z.object({ path: z.string(), bytes: z.int() }),
  /** An image sent to be placed on a board (BRD-06). */
  "file.added": z.object({ mediaType: z.string(), bytes: z.int() }),
  "export.requested": z.object({ kind: z.enum(EXPORT_KINDS) }),
  /** The board as its editor's browser showed it, sent to be its card's picture (PRJ-08). */
  "preview.captured": z.object({ bytes: z.int() }),
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

/**
 * A board's screens reach whoever has it open, viewers and guests included (BRD-07): `screen.changed`,
 * announced with no entry once an image is drawn, reads as a screen's too.
 */
export const SCREENS_AUDIT_READERS = {
  screen: null,
  part: null,
  variables: null,
  asset: null,
  file: null,
  export: null,
  preview: null,
} as const satisfies Record<string, OrganizationAct | null>;
