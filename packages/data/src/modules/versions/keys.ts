import type { FeatureKeys } from "../../hooks/feature-keys";
import { within } from "../../hooks/scope";

const all = ["versions"] as const;
const scope = (organizationId: string, boardId?: string) =>
  [...all, within(organizationId, boardId)] as const;

export const versionsKeys = {
  all,
  scope,
  board: (organizationId: string, boardId: string) =>
    [...scope(organizationId, boardId), "board"] as const,
  detail: (organizationId: string, boardId: string, id: string, pageId: string | null) =>
    [...scope(organizationId, boardId), "detail", id, pageId] as const,
  play: (organizationId: string, boardId: string, id: string, pageId: string) =>
    [...scope(organizationId, boardId), "play", id, pageId] as const,
  ofScreen: (organizationId: string, boardId: string, screenId: string) =>
    [...scope(organizationId, boardId), "screen", screenId] as const,
} satisfies FeatureKeys<"versions">;
