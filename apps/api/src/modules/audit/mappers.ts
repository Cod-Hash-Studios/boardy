import type { AuditActorDTO, AuditEntryDTO } from "@app/types/modules/audit/dto";
import type { auditLog } from "./schema";

type AuditRow = typeof auditLog.$inferSelect;

function toAuditActorDTO(row: AuditRow): AuditActorDTO | null {
  switch (row.actorKind) {
    case null:
      return null;
    case "person":
      return {
        kind: "person",
        id: row.actorId,
        label: row.actorLabel,
        impersonated: row.impersonated,
      };
    case "operator":
      return { kind: "operator", id: row.actorId, label: row.actorLabel };
    case "job":
      // `audit_log_actor_columns` refuses a job without its name.
      if (row.actorJob === null)
        throw new Error(`Audit entry ${row.id} names a job without its name`);
      return { kind: "job", job: row.actorJob };
    case "agent":
      return {
        kind: "agent",
        id: row.actorId,
        label: row.actorLabel,
        linkId: row.actorAgentLinkId,
      };
  }
}

export function toAuditEntryDTO(row: AuditRow): AuditEntryDTO {
  return {
    id: row.id,
    organizationId: row.organizationId,
    action: row.action,
    actor: toAuditActorDTO(row),
    targetType: row.targetType,
    targetId: row.targetId,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
  };
}
