import type { VersionDTO } from "@app/types/modules/versions/dto";
import type { VersionRow } from "./queries";

export function toVersionDTO(row: VersionRow): VersionDTO {
  return {
    id: row.id,
    boardId: row.boardId,
    kind: row.kind,
    name: row.name,
    madeBy: {
      id: row.madeByUserId,
      name: row.madeByUserId === null ? null : row.madeByName || row.madeByEmail,
    },
    agent: row.agentName,
    screensChanged: row.screensChanged,
    createdAt: row.createdAt.toISOString(),
  };
}
