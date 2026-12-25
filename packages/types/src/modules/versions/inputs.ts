import { z } from "zod";
import { sha256Schema } from "../../inputs";
import { VERSION_LIMITS } from "./limits";

/** HIS-03: the board's state now, kept under a name. */
export const nameVersionSchema = z.object({
  name: z.string().trim().min(VERSION_LIMITS.nameMin).max(VERSION_LIMITS.name),
});

/** HIS-08: what is delivered: a section with all it holds, a screen, or the whole board for neither. */
export const deliverSchema = z
  .object({
    section: z.uuid().optional(),
    screen: z.uuid().optional(),
    /** What was looked at (`DeliveryDTO.state`, or the screen's): written since, nothing is delivered. */
    state: sha256Schema,
  })
  .refine((one) => !(one.section && one.screen));
export type DeliverInput = z.infer<typeof deliverSchema>;

/** `?page=`: the page looked at, else the version's first. */
export const versionQuerySchema = z.object({ page: z.uuid().optional() });
