import type { FeatureKeys } from "../../hooks/feature-keys";
import { within } from "../../hooks/scope";

const all = ["boards"] as const;
const scope = (organizationId: string, boardId?: string) =>
  [...all, within(organizationId, boardId)] as const;
const finds = (organizationId: string) => [...scope(organizationId), "found"] as const;

export const boardKeys = {
  all,
  scope,
  /** Every project's boards, as their cards list them. */
  lists: (organizationId: string) => [...scope(organizationId), "list"] as const,
  /** The boards last changed, whatever their project (BRD-49): a list, read again with the others. */
  recent: (organizationId: string) => [...scope(organizationId), "list", "recent"] as const,
  /** A project's boards, each search its own entry under it (PRJ-05). */
  list: (organizationId: string, projectId: string) =>
    [...scope(organizationId), "list", projectId] as const,
  search: (organizationId: string, projectId: string, q: string) =>
    [...scope(organizationId), "list", projectId, { q }] as const,
  finds,
  /** The organization's boards a search found, each words' own entry (BRD-45). */
  found: (organizationId: string, q: string) => [...finds(organizationId), { q }] as const,
  detail: (organizationId: string, id: string) => [...scope(organizationId, id), "detail"] as const,
  /** A board's public link (BRD-41). */
  publicLink: (organizationId: string, id: string) =>
    [...scope(organizationId, id), "public-link"] as const,
  /** A board's published prototypes (BRD-70). */
  publications: (organizationId: string, id: string) =>
    [...scope(organizationId, id), "publications"] as const,
} satisfies FeatureKeys<"boards">;
