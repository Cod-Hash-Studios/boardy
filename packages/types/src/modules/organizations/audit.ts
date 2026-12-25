import { z } from "zod";
import { openEnum } from "../../open-enum";
import type { OrganizationAct } from "../../permissions";
import { ORGANIZATION_FIELDS } from "./enums";

// The organizations module's share of the audit registries.

export const ORGANIZATIONS_AUDIT_TARGETS = ["organization", "member", "invitation"] as const;

export const ORGANIZATIONS_AUDIT_METADATA = {
  // Creation is recorded from Better Auth's endpoint.
  "organization.created": z.object({ name: z.string() }),
  "organization.updated": z.object({ fields: z.array(openEnum(ORGANIZATION_FIELDS)) }),
  "member.invited": z.object({ email: z.string(), role: z.string() }),
  "member.invitation_cancelled": z.object({ email: z.string() }),
  // Its email sent again and its expiry counted from then.
  "member.invitation_resent": z.object({ email: z.string() }),
  // Recorded by the cleanup job.
  "member.invitation_expired": z.object({ email: z.string() }),
  "member.joined": z.object({ role: z.string() }),
  "member.removed": z.object({ role: z.string() }),
  "member.role_changed": z.object({ from: z.string(), to: z.string() }),
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

export const ORGANIZATIONS_AUDIT_LISTS = {
  "organization.updated": { fields: ORGANIZATION_FIELDS },
} as const;

export const ORGANIZATIONS_AUDIT_READERS = {
  /** Membership changes are the audit log's to tell. */
  member: "readAuditLog",
  organization: null,
} as const satisfies Record<string, OrganizationAct | null>;
