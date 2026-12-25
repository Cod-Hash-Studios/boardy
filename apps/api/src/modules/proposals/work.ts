import { createHash } from "node:crypto";
import type { ImageSize } from "@app/types/modules/screens/enums";
import { type Grant, withTransaction } from "../../db/tenant";
import { lockBoard } from "../boards";
import { drawnAt, type ScreenRow, screensById } from "../screens";
import { findProposal, type ProposalRow, setProposalImage } from "./queries";

/** Where a proposal's page of one of its screens is served, after the board's address (PRP-06). */
export const pageFile = (
  { id, revision }: Pick<ProposalRow, "id" | "revision">,
  { path, contentRevision }: Pick<ScreenRow, "path" | "contentRevision">,
) => `${path}?p=${id}&r=${revision}.${contentRevision}`;

/** What an image of it is drawn from: another once the proposal, its screen or the size changed. */
export const drawnFrom = (
  { revision }: Pick<ProposalRow, "revision">,
  { contentRevision, w, frameH }: ScreenRow,
  size: ImageSize,
) => `${size} ${revision}.${contentRevision} ${w}x${frameH}`;

/**
 * What a proposal shows now: another once it is written again, or one of its screens is, a part or
 * the sheet it loads included, leaves the board or changes width.
 */
export const shownVersion = (
  { writing }: Pick<ProposalRow, "writing">,
  screens: readonly Pick<ScreenRow, "id" | "contentRevision" | "w">[],
): string => {
  const as = screens.map(({ id, contentRevision, w }) => `${id}.${contentRevision}.${w}`).sort();
  return `${writing}.${createHash("sha256").update(as.join()).digest("base64url")}`;
};

/**
 * Whether an opinion is of something else than what a proposal shows. Once it is decided of, its
 * screens move on without it, the keeping of it first: its own writing is then what counts.
 */
export const isStale = (
  { version }: { version: string },
  proposal: Pick<ProposalRow, "writing" | "state">,
  screens: Parameters<typeof shownVersion>[1],
): boolean =>
  proposal.state === "open"
    ? version !== shownVersion(proposal, screens)
    : !version.startsWith(`${proposal.writing}.`);

/** PRP-15: one screen of a proposal drawn as it shows it; nothing once either is gone. */
export async function drawProposalImage(
  grant: Grant,
  { proposalId, screenId, size }: { proposalId: string; screenId: string; size: ImageSize },
): Promise<void> {
  const [proposal, [screen]] = await Promise.all([
    findProposal(grant, proposalId),
    screensById(grant, [screenId]),
  ]);
  if (!proposal || !screen) return;
  const drawn = await drawnAt(grant, screen, pageFile(proposal, screen), size);
  if (!drawn) return;
  await withTransaction(async (tx) => {
    if (!(await lockBoard(grant, proposal.boardId, tx))) return;
    await setProposalImage(
      grant,
      { proposalId, screenId },
      { imageKey: drawn.key, imageWidth: drawn.width, imageOf: drawnFrom(proposal, screen, size) },
      tx,
    );
  });
}
