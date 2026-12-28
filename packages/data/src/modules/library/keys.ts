import type { SearchLibraryInput } from "@app/types/modules/library/inputs";
import type { FeatureKeys } from "../../hooks/feature-keys";
import { within } from "../../hooks/scope";

const all = ["library"] as const;
const scope = (organizationId: string) => [...all, within(organizationId)] as const;

export type LibrarySought = Pick<
  SearchLibraryInput,
  "words" | "kind" | "type" | "device" | "colour"
>;

export const libraryKeys = {
  all,
  /** The library is the same for everyone, but is asked as a member of an organization. */
  search: (organizationId: string, sought: LibrarySought) =>
    [...scope(organizationId), "search", sought] as const,
  /** One of them, with its typefaces and its recipe. */
  one: (organizationId: string, id: string) => [...scope(organizationId), "one", id] as const,
} satisfies FeatureKeys<"library">;
