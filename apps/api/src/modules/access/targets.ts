import type { TargetKind } from "@app/types/modules/access/enums";
import { defineHook } from "../../common/hooks";
import type { Grant } from "../../db/tenant";

/** A project or a board as `access` needs it: its project, its name, and whether it waits in the archives. */
export interface TargetState {
  projectId: string;
  name: string;
  archived: boolean;
}

/**
 * The organization holding `id`, in its grant, when it is a live one the person is a member of:
 * `null` alike for another's row and for a row of nowhere, which one statement cannot tell apart.
 */
export type FindTargetHolder = (personId: string, id: string) => Promise<Grant | null>;

export type ResolveTarget = (grant: Grant, id: string) => Promise<TargetState | null>;

/** Each of `ids` in the grant's organization by its name, in one read: a row of no such kind is absent. */
export type NameTargets = (grant: Grant, ids: readonly string[]) => Promise<Map<string, string>>;

export interface Targets extends Record<TargetKind, ResolveTarget> {
  /** Where a target is, for a link that names it alone (`placeOf`). */
  holders: Record<TargetKind, FindTargetHolder>;
  /** Many targets named at once, for a list that names each (`agents`' scopes). */
  names: Record<TargetKind, NameTargets>;
  /**
   * The live board a public link's token names, in its organization's grant, for anyone (BRD-41):
   * a request to change it starts there (SHR-10). `null` for a token that opens no board.
   */
  byPublicLink: (token: string) => Promise<{ grant: Grant; boardId: string; name: string } | null>;
}

/**
 * Declared here, filled by `projects` and `boards`, which sit above `access` (`docs/ARCHITECTURE.md`):
 * `access` imports neither. `null` for a row of no such kind in the grant's organization.
 */
export const targetsHook = defineHook<Targets>("access.targets");
