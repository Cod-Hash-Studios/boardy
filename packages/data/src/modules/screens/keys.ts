import type { FeatureKeys } from "../../hooks/feature-keys";
import { within } from "../../hooks/scope";

const all = ["screens"] as const;
const scope = (organizationId: string, boardId?: string) =>
  [...all, within(organizationId, boardId)] as const;
const sheets = (organizationId: string) => [...scope(organizationId), "variables"] as const;
const exports = (organizationId: string) => [...scope(organizationId), "export"] as const;

export const screenKeys = {
  all,
  scope,
  play: (organizationId: string, boardId: string, pageId: string | null) =>
    [...scope(organizationId, boardId), "play", { pageId }] as const,
  /** BRD-55: a screen's elements, one line each, by its path. */
  tree: (organizationId: string, boardId: string, path: string) =>
    [...scope(organizationId, boardId), "tree", path] as const,
  /** BRD-57: a screen's file, its elements marked with their places. */
  file: (organizationId: string, boardId: string, path: string) =>
    [...scope(organizationId, boardId), "file", path] as const,
  sheets,
  variables: (organizationId: string, projectId: string) =>
    [...sheets(organizationId), projectId] as const,
  /** A board's, or every board's. */
  outline: (organizationId: string, boardId?: string) =>
    [...scope(organizationId, boardId), "outline"] as const,
  exports,
  export: (organizationId: string, id: string) => [...exports(organizationId), id] as const,
  bounds: (organizationId: string) => [...scope(organizationId), "bounds"] as const,
  copyDestinations: (organizationId: string, boardId: string) =>
    [...scope(organizationId, boardId), "copy-destinations"] as const,
} satisfies FeatureKeys<"screens">;
