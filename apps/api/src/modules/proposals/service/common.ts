import type { Access } from "@app/types/modules/access/enums";
import type { ProposalDetailDTO, ProposalDTO } from "@app/types/modules/proposals/dto";
import { eachOf } from "../../../common/each-of";
import { notFound } from "../../../common/errors";
import type { Executor, Grant } from "../../../db/tenant";
import type { Caller } from "../../auth";
import { type BoardRow, requireBoard } from "../../boards";
import { agentLinksHook } from "../../comments";
import {
  READS,
  readHtml,
  type ScreenRead,
  type ScreenRow,
  screensById,
  tokenOf,
  versionsOf,
} from "../../screens";
import { applied, type Difference, shownOn } from "../apply";
import { groundOf } from "../ground";
import { toProposalDTO } from "../mappers";
import {
  differencesOf,
  findProposal,
  type Kept,
  keptOn,
  type ListedProposal,
  listedProposals,
  opinionsOf,
  type ProposalRow,
  type ProposalScreenRow,
  pageOfProposal,
  screensOfProposals,
  type Target,
} from "../queries";

export const proposalGone = () => notFound("No such proposal");

/** The file a proposal is put on, one of its screens as it is now being `screen`. */
export function groundIn(
  screen: ScreenRow,
  on: ProposalScreenRow,
  target: Pick<ProposalRow, "screenId" | "sectionId">,
  kept: readonly Kept[],
) {
  const live = { key: screen.fileKey, versions: versionsOf(screen), bytes: screen.sizeBytes };
  return groundOf(live, on, target, kept);
}

/** The agents proposals were written by or decided through, by name. */
export function agentsOf(
  grant: Grant,
  rows: readonly Pick<ProposalRow, "authorAgentLinkId" | "decidedThroughAgentLinkId">[],
  tx?: Executor,
) {
  const ids = rows
    .flatMap((row) => [row.authorAgentLinkId, row.decidedThroughAgentLinkId])
    .filter((id) => id !== null);
  return agentLinksHook.get().names(grant, [...new Set(ids)], tx);
}

/** What a proposal does to one screen of those it changes. */
export const partOf = (
  { mood, layout, content }: ProposalDetailDTO["difference"],
  screenId: string,
): Difference => ({
  mood,
  layout: layout.filter((one) => one.screenId === screenId),
  content: content.filter((one) => one.screenId === screenId),
});

/**
 * The proposals as they are read: each on the screens its board shows, so one whose screens are all
 * in the archives is left out and comes back with them.
 */
export async function proposalDTOs(
  { grant, agent }: Caller,
  board: { id: string; projectId: string },
  rows: readonly ListedProposal[],
  tx?: Executor,
): Promise<ProposalDTO[]> {
  const on = await screensOfProposals(
    grant,
    rows.map((row) => row.id),
    tx,
  );
  const screenIds = [...new Set(on.map((one) => one.screenId))];
  const [found, kept] = await Promise.all([
    screensById(grant, screenIds, tx),
    keptOn(grant, screenIds, tx),
  ]);
  const screens = new Map(found.map((screen) => [screen.id, screen]));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const placed = on.flatMap((one) => {
    const screen = screens.get(one.screenId);
    const row = byId.get(one.proposalId);
    if (!screen || !row) return [];
    const ground = groundIn(screen, one, row, kept);
    return [{ on: one, screen, ground, changed: !ground.versions.includes(one.baseSha256) }];
  });
  // Judged on the file each is put on, read once however many proposals stand on it; one decided of
  // is judged once it is open again, so what a board decided weighs nothing on each read.
  const moved = placed.filter(
    (one) =>
      one.changed && one.on.fileKey === null && byId.get(one.on.proposalId)?.state === "open",
  );
  const differences = await differencesOf(
    grant,
    [...new Set(moved.map((one) => one.on.proposalId))],
    tx,
  );
  const files = new Map(
    await eachOf(
      [...new Set(moved.map(({ ground }) => ground.key))],
      READS,
      async (key) => [key, await readHtml(grant, key)] as const,
    ),
  );
  const lost = new Map<string, string[]>();
  for (const { on: at, ground } of moved) {
    const difference = differences.get(at.proposalId);
    if (!difference) continue;
    // Each goes through a whole file: the other requests have their turn between two.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const html = files.get(ground.key) ?? "";
    lost.set(
      `${at.proposalId} ${at.screenId}`,
      applied(html, partOf(difference, at.screenId)).lost,
    );
  }
  const [links, opinions] = await Promise.all([
    agentsOf(grant, rows, tx),
    // A client is nobody an agent works for: what they say reaches it through its person alone.
    opinionsOf(grant, agent ? [] : rows.map((row) => row.id), tx),
  ]);
  const token = tokenOf(grant, board);
  return rows.flatMap((row) => {
    const shown = placed.flatMap(({ on: one, screen, changed }) =>
      one.proposalId === row.id
        ? [{ screen, on: one, changed, lost: lost.get(`${row.id} ${screen.id}`) ?? [] }]
        : [],
    );
    shown.sort((one, other) => one.screen.path.localeCompare(other.screen.path, "en"));
    return shown.length > 0
      ? [
          toProposalDTO(row, shown, {
            links,
            token,
            opinions: opinions.filter((one) => one.proposalId === row.id),
            inPlace:
              row.state === "open" &&
              shown.some(({ screen }) =>
                kept.some(
                  (left) =>
                    left.proposalId === row.id &&
                    left.screenId === screen.id &&
                    versionsOf(screen).includes(left.keptSha256),
                ),
              ),
          }),
        ]
      : [];
  });
}

export async function proposalDTO(
  caller: Caller,
  board: { id: string; projectId: string },
  id: string,
  tx?: Executor,
): Promise<ProposalDTO> {
  const [dto] = await proposalDTOs(
    caller,
    board,
    await listedProposals(caller.grant, { id }, tx),
    tx,
  );
  if (!dto) throw proposalGone();
  return dto;
}

/** A proposal of a board the caller reaches with `needed`; else as none (0013). */
export async function requireProposal(caller: Caller, id: string, needed: Access) {
  const row = await findProposal(caller.grant, id);
  if (!row) throw proposalGone();
  const { board } = await requireBoard(caller, row.boardId, needed, proposalGone);
  return { row, board };
}

export const auditOf = (
  caller: Caller,
  board: BoardRow,
  { letter, name }: { letter: string; name: string },
) =>
  ({
    grant: caller.grant,
    actor: caller.actor,
    targetType: "board",
    targetId: board.id,
    boards: [board],
    metadata: { name: `${letter}, ${name}` },
  }) as const;

export function targetOf({ screenId, sectionId }: ProposalRow): Target {
  if (screenId !== null) return { screenId };
  if (sectionId !== null) return { sectionId };
  throw new Error("A proposal stands behind a screen or a section");
}

/** PRP-06: a screen's file as a proposal of its board shows it, for the screens' origin. */
export async function proposalPage(
  grant: Grant,
  { html, versions, ...at }: ScreenRead & { proposalId: string },
): Promise<string | null> {
  const on = await pageOfProposal(grant, at);
  if (!on) return null;
  const difference = partOf(on.difference, at.screenId);
  if (on.fileKey) return applied(await readHtml(grant, on.fileKey), difference).html;
  const target = { screenId: on.targetScreenId, sectionId: on.sectionId };
  const ground = groundOf({ html, versions }, on, target, await keptOn(grant, [at.screenId]));
  const under = "html" in ground ? ground.html : await readHtml(grant, ground.key);
  return (await shownOn(under, () => readHtml(grant, on.baseKey), difference)).html;
}
