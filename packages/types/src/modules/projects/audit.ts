import { z } from "zod";
import type { OrganizationAct } from "../../permissions";

export const PROJECTS_AUDIT_TARGETS = ["project"] as const;

/**
 * A logo in an entry: its colour and whether it holds an image, never the image. An entry written
 * while a logo was a mark on one of four colours keeps both as it recorded them.
 */
const logo = z.object({
  color: z.string(),
  image: z.boolean().optional(),
  mark: z.string().optional(),
});

/** One schema for both its actions: an answer's new shape would break a client already deployed. */
const named = z.object({ name: z.string() });

export const PROJECTS_AUDIT_METADATA = {
  "project.created": z.object({ name: z.string(), logo }),
  "project.renamed": z.object({ from: z.string(), to: z.string() }),
  "project.logo_changed": z.object({ from: logo, to: logo }),
  /** Its design rules written, their text never kept here. */
  "project.rules_written": named,
  "project.archived": named,
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

/** A project's name and logo show to everyone on it, viewers and guests of its boards included (PRJ-03); `live` narrows a guest's. */
export const PROJECTS_AUDIT_READERS = {
  project: null,
} as const satisfies Record<string, OrganizationAct | null>;
