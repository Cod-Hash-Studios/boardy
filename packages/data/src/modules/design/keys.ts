import type { FeatureKeys } from "../../hooks/feature-keys";
import { within } from "../../hooks/scope";

const all = ["design"] as const;
const scope = (organizationId: string, boardId?: string) =>
  [...all, within(organizationId, boardId)] as const;
/** What a board may take from the others: a part written on any of them changes it. */
const libraries = (organizationId: string) => [...scope(organizationId), "library"] as const;

export const designKeys = {
  all,
  scope,
  tokens: (organizationId: string, boardId: string) =>
    [...scope(organizationId, boardId), "tokens"] as const,
  components: (organizationId: string, boardId: string) =>
    [...scope(organizationId, boardId), "components"] as const,
  libraries,
  library: (organizationId: string, boardId: string) =>
    [...libraries(organizationId), boardId] as const,
  component: (organizationId: string, boardId: string, name: string) =>
    [...scope(organizationId, boardId), "component", name] as const,
  code: (organizationId: string, boardId: string, file: string, at: number | null) =>
    [...scope(organizationId, boardId), "code", file, at] as const,
  tokenFiles: (organizationId: string, boardId: string) =>
    [...scope(organizationId, boardId), "token-files"] as const,
  delivery: (organizationId: string, boardId: string) =>
    [...scope(organizationId, boardId), "delivery"] as const,
  deliveryChanges: (organizationId: string, boardId: string, file: string) =>
    [...scope(organizationId, boardId), "delivery-changes", file] as const,
  preview: (organizationId: string, boardId: string, file: string) =>
    [...scope(organizationId, boardId), "preview", file] as const,
  survey: (organizationId: string, boardId: string, page: string | null) =>
    [...scope(organizationId, boardId), "survey", page] as const,
} satisfies FeatureKeys<"design">;
