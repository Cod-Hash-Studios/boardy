import { z } from "zod";
import { ARCHIVED_KINDS } from "./enums";

export const archiveEntrySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(ARCHIVED_KINDS),
    /** Its name when deleted. */
    label: z.string(),
    /** Where it was, by its holder's name: "from the board Maquettes app" (ARC-06). */
    place: z.object({ kind: z.enum(["project", "board"]), name: z.string() }).nullable(),
    /** What it held, a project's boards for one: "Projet entier, 4 tableaux". */
    holds: z.int().nonnegative().nullable(),
    deletedBy: z.object({ name: z.string().nullable(), agent: z.string().nullable() }),
    deletedAt: z.iso.datetime(),
    daysLeft: z.int().nonnegative(),
  })
  .meta({ id: "ArchiveEntryDTO" });
export type ArchiveEntryDTO = z.infer<typeof archiveEntrySchema>;

export const restoredSchema = z
  .object({ restoredTo: z.object({ kind: z.enum(ARCHIVED_KINDS), id: z.uuid() }) })
  .meta({ id: "ArchiveRestoredDTO" });
