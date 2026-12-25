import { z } from "zod";
import type { AuditAction } from "./audit";
import { ACCESS_AUDIT_READERS } from "./modules/access/audit";
import { AGENTS_AUDIT_READERS } from "./modules/agents/audit";
import { AI_AUDIT_READERS } from "./modules/ai/audit";
import { ARCHIVES_AUDIT_READERS } from "./modules/archives/audit";
import { BOARDS_AUDIT_READERS, type BOARDS_AUDIT_TARGETS } from "./modules/boards/audit";
import { COMMENTS_AUDIT_READERS, type COMMENTS_AUDIT_TARGETS } from "./modules/comments/audit";
import { ORGANIZATIONS_AUDIT_READERS } from "./modules/organizations/audit";
import { PROJECTS_AUDIT_READERS } from "./modules/projects/audit";
import { PROPOSALS_AUDIT_READERS } from "./modules/proposals/audit";
import { SCREENS_AUDIT_READERS, type SCREENS_AUDIT_TARGETS } from "./modules/screens/audit";
import { VERSIONS_AUDIT_READERS, type VERSIONS_AUDIT_TARGETS } from "./modules/versions/audit";
import type { OrganizationAct } from "./permissions";
import { registry } from "./registry";

/*
 * Each audited write is announced after commit to the organization's open streams, by action and
 * ids only, never by what a row holds.
 */

/** `member` for `member.invited`. */
export type AuditSubject = AuditAction extends `${infer S}.${string}` ? S : never;

/**
 * The act a role needs to hear of a subject's changes, matching the guard on the screen that
 * shows it. `null` lets any member hear.
 */
export type AuditSubjectReaders = Record<AuditSubject, OrganizationAct | null>;

export const AUDIT_SUBJECT_READERS = registry("AUDIT_SUBJECT_READERS", {
  organizations: ORGANIZATIONS_AUDIT_READERS,
  ai: AI_AUDIT_READERS,
  access: ACCESS_AUDIT_READERS,
  archives: ARCHIVES_AUDIT_READERS,
  projects: PROJECTS_AUDIT_READERS,
  boards: BOARDS_AUDIT_READERS,
  screens: SCREENS_AUDIT_READERS,
  agents: AGENTS_AUDIT_READERS,
  comments: COMMENTS_AUDIT_READERS,
  versions: VERSIONS_AUDIT_READERS,
  proposals: PROPOSALS_AUDIT_READERS,
}) satisfies AuditSubjectReaders;

/** The subjects that live on a board: a change of one says on which (`RealtimeChange.boards`). */
export type BoardSubject =
  | (typeof BOARDS_AUDIT_TARGETS)[number]
  | (typeof SCREENS_AUDIT_TARGETS)[number]
  | (typeof COMMENTS_AUDIT_TARGETS)[number]
  | (typeof VERSIONS_AUDIT_TARGETS)[number]
  | keyof typeof PROPOSALS_AUDIT_READERS;

export function subjectOf(action: string): string {
  const dot = action.indexOf(".");
  return dot === -1 ? action : action.slice(0, dot);
}

const changedBoardSchema = z.object({ id: z.string(), projectId: z.string() });
export type ChangedBoard = z.infer<typeof changedBoardSchema>;

/**
 * `ids` is `null` when too many to name. `boards` are those the change reached, so a tab that shows
 * another reads nothing again; `null` for any of the organization's. `action` is a plain string so an older build can still
 * read a newer action and refresh everything.
 */
export const realtimeChangeSchema = z.object({
  action: z.string(),
  ids: z.array(z.string()).nullable(),
  boards: z.array(changedBoardSchema).nullable().default(null),
});
export type RealtimeChange = z.infer<typeof realtimeChangeSchema>;

/** On `ready` the client reads everything again. `changes: null` means anything may have changed. */
export const realtimeEventSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("ready") }),
    z.object({ type: z.literal("heartbeat") }),
    z.object({
      type: z.literal("changed"),
      changes: z.array(realtimeChangeSchema).nullable(),
    }),
  ])
  .meta({ id: "RealtimeEvent" });
export type RealtimeEvent = z.infer<typeof realtimeEventSchema>;
