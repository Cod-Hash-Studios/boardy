import type { z } from "zod";
import type { OrganizationAct } from "../../permissions";
import { PROJECTS_AUDIT_METADATA } from "../projects/audit";

/**
 * A proposal's letter and name, in the schema of the actions that name something: an answer's new
 * shape, or a new kind of target, would break a client already deployed. Its target is its board.
 */
const named = PROJECTS_AUDIT_METADATA["project.archived"];

export const PROPOSALS_AUDIT_METADATA = {
  "proposal.created": named,
  "proposal.changed": named,
  "proposal.deleted": named,
  "proposal.kept": named,
  "proposal.discarded": named,
  "proposal.reopened": named,
  /** The client a link is for, then the one they prefer. */
  "proposal.link_created": named,
  "proposal.link_revoked": named,
  "proposal.opinion_sent": named,
} as const satisfies Record<`${string}.${string}`, z.ZodType>;

/** A board's proposals reach whoever has it open, by their id alone: the read holds the access. */
export const PROPOSALS_AUDIT_READERS = {
  proposal: null,
} as const satisfies Record<string, OrganizationAct | null>;
