import { type AuditSubject, type RealtimeChange, subjectOf } from "@app/types";
import { accessStale } from "../modules/access/stale";
import { agentsStale } from "../modules/agents/stale";
import { aiStale } from "../modules/ai/stale";
import { archivesStale } from "../modules/archives/stale";
import { auditKeys } from "../modules/audit/keys";
import { boardsStale } from "../modules/boards/stale";
import { commentsStale } from "../modules/comments/stale";
import { designStale } from "../modules/design/stale";
import { organizationsStale } from "../modules/organizations/stale";
import { projectsStale } from "../modules/projects/stale";
import { proposalsStale } from "../modules/proposals/stale";
import { screensStale } from "../modules/screens/stale";
import { versionsStale } from "../modules/versions/stale";
import { staleBySubject } from "./assemble";
import type { StaleKeys } from "./stale-share";

/** Adds the audit log, since every organization write records an audit entry in its transaction. */
export function staleAfterWrite(...moduleKeys: (readonly unknown[])[]): (readonly unknown[])[] {
  return [...moduleKeys, auditKeys.all];
}

/** Keyed by every `AuditSubject`, so a new subject does not compile until a module names its keys. */
export type RealtimeStale = Record<AuditSubject, StaleKeys>;

/** Literal parts, never spreads, so a part named twice is a TypeScript error (TS1117). */
export const REALTIME_STALE: RealtimeStale = staleBySubject({
  organizations: organizationsStale,
  ai: aiStale,
  access: accessStale,
  archives: archivesStale,
  projects: projectsStale,
  boards: boardsStale,
  screens: screensStale,
  design: designStale,
  agents: agentsStale,
  comments: commentsStale,
  versions: versionsStale,
  proposals: proposalsStale,
});

/**
 * What a change leaves stale of the boards it names, or of the whole organization when it names none
 * or its subject is unknown.
 */
export function staleAfterChange(
  { action, boards }: Pick<RealtimeChange, "action" | "boards">,
  organizationId: string,
): (readonly unknown[])[] {
  const subject = subjectOf(action);
  const stale: Record<string, RealtimeStale[AuditSubject]> = REALTIME_STALE;
  const keys = subject in stale ? stale[subject] : undefined;
  if (!keys) return staleInOrganization(organizationId);
  const reached = boards
    ? boards.flatMap((board) => keys(organizationId, board))
    : keys(organizationId);
  return [...reached, auditKeys.scope(organizationId)];
}

export function staleInOrganization(organizationId: string): (readonly unknown[])[] {
  const all = Object.values(REALTIME_STALE).flatMap((keys) => keys(organizationId));
  return [...all, auditKeys.scope(organizationId)];
}
