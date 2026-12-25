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
} satisfies FeatureKeys<"versions">;
