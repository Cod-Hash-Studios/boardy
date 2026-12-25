import { z } from "zod";
import type { OrganizationAct } from "../../permissions";

export const VERSIONS_AUDIT_TARGETS = ["version"] as const;

export const VERSIONS_AUDIT_METADATA = {
  "version.named": z.object({ name: z.string(), board: z.string() }),
  /** `screens`: how many were delivered. */
  "version.delivered": z.object({ board: z.string(), screens: z.int().nonnegative() }),
  /** `kept`: the version that holds what the restore replaced. */
  "version.restored": z.object({ board: z.string(), kept: z.uuid() }),
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

/** A board's history reaches whoever has it open, by its id alone: the read holds the access. */
export const VERSIONS_AUDIT_READERS = {
  version: null,
} as const satisfies Record<string, OrganizationAct | null>;
