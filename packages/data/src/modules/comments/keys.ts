import type { ThreadState } from "@app/types/modules/comments/inputs";
import type { FeatureKeys } from "../../hooks/feature-keys";
import { within } from "../../hooks/scope";

const all = ["comments"] as const;
const scope = (organizationId: string, boardId?: string) =>
  [...all, within(organizationId, boardId)] as const;

export const commentsKeys = {
  all,
  scope,
  board: (organizationId: string, boardId: string) =>
    [...scope(organizationId, boardId), "board"] as const,
  threads: (organizationId: string, boardId: string, state: ThreadState) =>
    [...scope(organizationId, boardId), "board", state] as const,
} satisfies FeatureKeys<"comments">;
