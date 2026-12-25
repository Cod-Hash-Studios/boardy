import { z } from "zod";
import type { OrganizationAct } from "../../permissions";
import { SHARE_ACCESS, TARGET_KINDS } from "./enums";

export const ACCESS_AUDIT_TARGETS = ["share"] as const;

const shareMetadata = z.object({
  target: z.object({ kind: z.enum(TARGET_KINDS), id: z.uuid() }),
  access: z.enum(SHARE_ACCESS),
});

export const ACCESS_AUDIT_METADATA = {
  "share.created": shareMetadata,
  "share.changed": shareMetadata,
  "share.withdrawn": shareMetadata,
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

/** Who shares what reads as who works on what: the members who may share hear of it. */
export const ACCESS_AUDIT_READERS = {
  share: "share",
} as const satisfies Record<string, OrganizationAct | null>;
