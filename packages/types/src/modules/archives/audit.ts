import { z } from "zod";
import type { OrganizationAct } from "../../permissions";
import { ARCHIVED_KINDS } from "./enums";

export const ARCHIVES_AUDIT_TARGETS = ["archive_entry"] as const;

const entryMetadata = z.object({ kind: z.enum(ARCHIVED_KINDS), label: z.string() });

export const ARCHIVES_AUDIT_METADATA = {
  "archive_entry.restored": entryMetadata,
  "archive_entry.purged": entryMetadata,
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

export const ARCHIVES_AUDIT_READERS = {
  archive_entry: "readArchives",
} as const satisfies Record<string, OrganizationAct | null>;
