import type { z } from "zod";
import { keysOf } from "./keys";
import { ACCESS_AUDIT_METADATA, ACCESS_AUDIT_TARGETS } from "./modules/access/audit";
import { AGENTS_AUDIT_METADATA, AGENTS_AUDIT_TARGETS } from "./modules/agents/audit";
import { AI_AUDIT_METADATA } from "./modules/ai/audit";
import { ARCHIVES_AUDIT_METADATA, ARCHIVES_AUDIT_TARGETS } from "./modules/archives/audit";
import { BOARDS_AUDIT_METADATA, BOARDS_AUDIT_TARGETS } from "./modules/boards/audit";
import { COMMENTS_AUDIT_METADATA, COMMENTS_AUDIT_TARGETS } from "./modules/comments/audit";
import {
  ORGANIZATIONS_AUDIT_LISTS,
  ORGANIZATIONS_AUDIT_METADATA,
  ORGANIZATIONS_AUDIT_TARGETS,
} from "./modules/organizations/audit";
import { PROJECTS_AUDIT_METADATA, PROJECTS_AUDIT_TARGETS } from "./modules/projects/audit";
import { PROPOSALS_AUDIT_METADATA } from "./modules/proposals/audit";
import { SCREENS_AUDIT_METADATA, SCREENS_AUDIT_TARGETS } from "./modules/screens/audit";
import { VERSIONS_AUDIT_METADATA, VERSIONS_AUDIT_TARGETS } from "./modules/versions/audit";
import { names, ownersOf, registry } from "./registry";

/**
 * `operator` is a platform operator acting in their own name on an organization they are not
 * a member of; `agent` a person's agent link, acting as its person. An entry nobody performed,
 * such as a vendor callback, has no actor.
 */
export const AUDIT_ACTOR_KINDS = ["person", "operator", "job", "agent"] as const;

export const AUDIT_JOBS = ["cleanup"] as const;
export type AuditJob = (typeof AUDIT_JOBS)[number];

export const AUDIT_TARGET_TYPES = names("AUDIT_TARGET_TYPES", {
  organizations: ORGANIZATIONS_AUDIT_TARGETS,
  access: ACCESS_AUDIT_TARGETS,
  archives: ARCHIVES_AUDIT_TARGETS,
  projects: PROJECTS_AUDIT_TARGETS,
  boards: BOARDS_AUDIT_TARGETS,
  screens: SCREENS_AUDIT_TARGETS,
  agents: AGENTS_AUDIT_TARGETS,
  comments: COMMENTS_AUDIT_TARGETS,
  versions: VERSIONS_AUDIT_TARGETS,
});
export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number];

/** The part's name is also the web's message namespace, `<m>.audit.action.<action>`. */
const AUDIT_PARTS = {
  organizations: ORGANIZATIONS_AUDIT_METADATA,
  ai: AI_AUDIT_METADATA,
  access: ACCESS_AUDIT_METADATA,
  archives: ARCHIVES_AUDIT_METADATA,
  projects: PROJECTS_AUDIT_METADATA,
  boards: BOARDS_AUDIT_METADATA,
  screens: SCREENS_AUDIT_METADATA,
  agents: AGENTS_AUDIT_METADATA,
  comments: COMMENTS_AUDIT_METADATA,
  versions: VERSIONS_AUDIT_METADATA,
  proposals: PROPOSALS_AUDIT_METADATA,
} as const;

/**
 * Each audit action, `<subject>.<past participle>`, with the shape it records, so a new verb must
 * say what it records. No `pgEnum` mirrors it, since each new verb would then need a migration.
 *
 * Values stay small flat scalars. A copied row would become a second database that no
 * erasure request reaches.
 */
export const AUDIT_METADATA = registry("AUDIT_METADATA", AUDIT_PARTS) satisfies Record<
  `${string}.${string}`,
  z.ZodType
>;

export const AUDIT_OWNER = ownersOf(AUDIT_PARTS);

export const AUDIT_ACTIONS = keysOf(AUDIT_METADATA);
export type AuditAction = keyof typeof AUDIT_METADATA;

export type AuditMetadataByAction = {
  [A in AuditAction]: z.infer<(typeof AUDIT_METADATA)[A]>;
};

/** The stored shape, when the action is not statically known. */
export type AuditMetadata = AuditMetadataByAction[AuditAction];

/** `never` is excluded first, since it extends every type, as an empty enum's value would be. */
type ListKeysOf<M> = {
  [K in keyof M]: [M[K]] extends [never] ? never : M[K] extends readonly unknown[] ? K : never;
}[keyof M];

type ActionsWithLists = {
  [A in AuditAction]: [ListKeysOf<AuditMetadataByAction[A]>] extends [never] ? never : A;
}[AuditAction];

/** A list of free strings maps to `never`, so it cannot satisfy the type. */
type AuditLists = {
  [A in ActionsWithLists]: {
    [K in ListKeysOf<
      AuditMetadataByAction[A]
    >]: AuditMetadataByAction[A][K] extends readonly (infer V)[]
      ? string extends V
        ? never
        : readonly V[]
      : never;
  };
};

/**
 * The closed values of every list an action records, so the web can label each one.
 * An action whose list is missing here, or holds free strings, fails to compile.
 */
export const AUDIT_LISTS = registry("AUDIT_LISTS", {
  organizations: ORGANIZATIONS_AUDIT_LISTS,
}) satisfies AuditLists;
