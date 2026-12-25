import type { ObjectKey } from "../storage";
import type { Kept, ProposalScreenRow } from "./queries";

/** The file a proposal is put on, by every SHA-256 it goes by. */
interface Ground {
  key: ObjectKey;
  versions: readonly string[];
  bytes: number;
}

/**
 * What a proposal is put on: its screen as it is now, or, while the screen is as another proposal
 * kept behind the same place left it, what the screen was before that one. So each still shows
 * itself, and keeping one after another never adds the two up. One written on what was kept stands
 * on it.
 */
export function groundOf<Live extends Pick<Ground, "versions">>(
  live: Live,
  on: Pick<ProposalScreenRow, "screenId" | "baseSha256">,
  target: { screenId: string | null; sectionId: string | null },
  kept: readonly Kept[],
): Live | Ground {
  if (live.versions.includes(on.baseSha256)) return live;
  const left = kept.find(
    (one) =>
      one.screenId === on.screenId &&
      one.targetScreenId === target.screenId &&
      one.sectionId === target.sectionId &&
      live.versions.includes(one.keptSha256),
  );
  return left
    ? { key: left.beforeKey, versions: left.beforeVersions, bytes: left.beforeBytes }
    : live;
}
