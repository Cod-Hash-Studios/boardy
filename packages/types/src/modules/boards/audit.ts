import { z } from "zod";
import type { OrganizationAct } from "../../permissions";
import { NODE_KINDS } from "./enums";

export const BOARDS_AUDIT_TARGETS = ["board", "page", "node"] as const;

const named = z.object({ name: z.string() });
const renamed = z.object({ from: z.string(), to: z.string() });

export const BOARDS_AUDIT_METADATA = {
  "board.created": named,
  "board.renamed": renamed,
  "board.archived": z.object({ name: z.string() }),
  /** BRD-47: made whole from another board, named as it was then, with so many screens. */
  "board.copied": z.object({ name: z.string(), from: z.string(), screens: z.int() }),
  /** BRD-47: copied to another organization, said in the one it left, never where it went. */
  "board.copied_out": named,
  /** BRD-42: what its pages are drawn on; `null` for the page's own. */
  "board.background_changed": z.object({ name: z.string(), background: z.string().nullable() }),
  /** BRD-41: its public link made, and taken back. */
  "board.made_public": z.object({ name: z.string() }),
  "board.made_private": z.object({ name: z.string() }),
  /** BRD-70: a prototype of it published at its own address, changed, and cut. */
  "board.prototype_published": z.object({ name: z.string(), prototype: z.string() }),
  "board.prototype_changed": z.object({ name: z.string(), prototype: z.string() }),
  "board.prototype_cut": z.object({ name: z.string(), prototype: z.string() }),
  "page.created": z.object({ name: z.string(), position: z.int() }),
  "page.renamed": renamed,
  "page.moved": z.object({ from: z.int(), to: z.int() }),
  /** Once per batch: what it applied and what it passed over (BRD-10). */
  "page.changed": z.object({ applied: z.int(), skipped: z.int() }),
  "page.archived": z.object({ name: z.string() }),
  "node.archived": z.object({ kind: z.enum(NODE_KINDS), name: z.string() }),
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

/** A board's changes reach whoever has it open, viewers and guests included (BRD-02, BRD-07). */
export const BOARDS_AUDIT_READERS = {
  board: null,
  page: null,
  node: null,
} as const satisfies Record<string, OrganizationAct | null>;
