import type { CommentDTO, ThreadDTO } from "@app/types/modules/comments/dto";
import type { CommentRow, ThreadRow } from "./queries";

export function toCommentDTO(row: CommentRow, links: ReadonlyMap<string, string>): CommentDTO {
  return {
    id: row.id,
    author: {
      id: row.authorUserId,
      name: row.authorUserId === null ? null : row.authorName || row.authorEmail,
      agent: row.authorAgentLinkId === null ? null : (links.get(row.authorAgentLinkId) ?? null),
    },
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toThreadDTO(
  row: ThreadRow,
  screen: { id: string; title: string; pageId: string },
  comments: readonly CommentRow[],
  links: ReadonlyMap<string, string>,
  callerId: string,
  /** The ids its screen's file holds; `null` when they are not known, and nothing is said lost. */
  ids: ReadonlySet<string> | null,
): ThreadDTO {
  const held = row.handedToAgentLinkId;
  const holder = held === null ? undefined : links.get(held);
  return {
    id: row.id,
    boardId: row.boardId,
    screen: { id: screen.id, title: screen.title, pageId: screen.pageId },
    x: row.x,
    y: row.y,
    element: row.element && {
      id: row.element.id,
      kind: row.element.kind,
      words: row.element.words,
      lost: ids !== null && !ids.has(row.element.id),
    },
    comments: comments.map((comment) => toCommentDTO(comment, links)),
    // A link gone with its person's account holds nothing any more.
    handedTo: held !== null && holder !== undefined ? { id: held, name: holder } : null,
    handedByMe: holder !== undefined && row.handedByUserId === callerId,
    handledAt: holder === undefined ? null : (row.handledAt?.toISOString() ?? null),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
