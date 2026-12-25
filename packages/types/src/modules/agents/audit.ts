import { z } from "zod";
import type { OrganizationAct } from "../../permissions";
import { AGENT_LINK_KINDS } from "./enums";

export const AGENTS_AUDIT_TARGETS = ["agent_link"] as const;

export const AGENTS_AUDIT_METADATA = {
  "agent_link.created": z.object({ name: z.string(), kind: z.enum(AGENT_LINK_KINDS) }),
  "agent_link.changed": z.object({ name: z.string() }),
  "agent_link.revoked": z.object({ name: z.string() }),
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

/** Any member hears a link changed, by its id alone: their own, in another tab, refreshes. */
export const AGENTS_AUDIT_READERS = {
  agent_link: null,
} as const satisfies Record<string, OrganizationAct | null>;
