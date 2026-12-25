import { LIMITS } from "@app/types";

const SUFFIX_LENGTH = 8;

/** Leaves room for a hyphen and the suffix. */
const STEM_MAX = LIMITS.organizationSlug - 1 - SUFFIX_LENGTH;

/**
 * The caller passes a UUID from its own runtime, so two "Acme" organizations
 * get different suffixes. `null` leaves the stem alone.
 */
export function organizationSlug(name: string, uuid: string | null): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, STEM_MAX)
    .replace(/-+$/, "");
  const stem = base || "org";
  return uuid === null ? stem : `${stem}-${uuid.slice(0, SUFFIX_LENGTH)}`;
}
