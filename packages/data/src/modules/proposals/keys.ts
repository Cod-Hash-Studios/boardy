import type { QueryOf } from "@app/types";
import type { FeatureKeys } from "../../hooks/feature-keys";
import { within } from "../../hooks/scope";

const all = ["proposals"] as const;
const scope = (organizationId: string, boardId?: string) =>
  [...all, within(organizationId, boardId)] as const;

export const proposalsKeys = {
  all,
  scope,
  board: (organizationId: string, boardId: string) =>
    [...scope(organizationId, boardId), "board"] as const,
  links: (organizationId: string, boardId: string) =>
    [...scope(organizationId, boardId), "links"] as const,
  mix: (organizationId: string, boardId: string, query: QueryOf<"GET /api/v1/boards/{id}/mix">) =>
    [...scope(organizationId, boardId), "mix", query] as const,
} satisfies FeatureKeys<"proposals">;
