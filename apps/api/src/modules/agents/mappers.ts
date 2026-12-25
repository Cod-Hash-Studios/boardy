import type { AgentLinkDTO } from "@app/types/modules/agents/dto";
import type { LinkRow, ScopeRow } from "./queries";

/** The key `names` holds a scope entry's name under. */
export const targetKey = (kind: "project" | "board", id: string) => `${kind}:${id}`;

/** `names`: each entry's project or board named as it is now; one gone is no longer shown. */
export function toAgentLinkDTO(
  row: LinkRow,
  scope: readonly ScopeRow[],
  names: ReadonlyMap<string, string>,
  callerId: string,
): AgentLinkDTO {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    capabilities: [...row.capabilities],
    scope: scope
      .filter((entry) => entry.agentLinkId === row.id)
      .flatMap((entry): AgentLinkDTO["scope"] => {
        if (entry.boardId === null) {
          const name = names.get(targetKey("project", entry.projectId));
          return name === undefined
            ? []
            : [{ kind: "project", id: entry.projectId, name, projectId: entry.projectId }];
        }
        const name = names.get(targetKey("board", entry.boardId));
        return name === undefined
          ? []
          : [{ kind: "board", id: entry.boardId, name, projectId: entry.projectId }];
      }),
    whole: row.whole,
    person: { id: row.userId, name: row.personName || row.personEmail },
    isOwn: row.userId === callerId,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    revision: row.revision,
  };
}
