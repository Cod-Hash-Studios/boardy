import type { ProposalDecisionDTO, ProposalDTO } from "@app/types/modules/proposals/dto";
import type { DecideProposalInput } from "@app/types/modules/proposals/inputs";
import { AppError } from "../../../common/errors";
import { checkRevision, type IfMatch } from "../../../common/revision";
import { type Grant, type Tx, withTransaction } from "../../../db/tenant";
import { recordAudit } from "../../audit";
import type { Caller } from "../../auth";
import { type BoardRow, requireBoard } from "../../boards";
import {
  assertRoomFor,
  assertWithinBounds,
  readHtml,
  readPaths,
  type ScreenRow,
  screensById,
  storeRewrites,
  versionsOf,
} from "../../screens";
import { applied, shownOn } from "../apply";
import { toDecisionDTO } from "../mappers";
import {
  clearKept,
  type Decision,
  decidedProposals,
  differencesOf,
  type Kept,
  keptOn,
  lockBehind,
  OPEN,
  type ProposalRow,
  type ProposalScreenRow,
  screensOfProposals,
  setDecision,
  setKept,
  type Target,
} from "../queries";
import { refused } from "../write";
import {
  agentsOf,
  auditOf,
  groundIn,
  partOf,
  proposalDTO,
  proposalGone,
  requireProposal,
  targetOf,
} from "./common";

/** PRP-10: what was decided on a board, the last first: read whole by an agent before it writes. */
export async function listDecisions(
  caller: Caller,
  boardId: string,
): Promise<ProposalDecisionDTO[]> {
  const { grant } = caller;
  await requireBoard(caller, boardId, "view");
  const rows = await decidedProposals(grant, boardId);
  const on = await screensOfProposals(
    grant,
    rows.map((row) => row.id),
  );
  const [screens, links] = await Promise.all([
    screensById(grant, [...new Set(on.map((one) => one.screenId))]),
    agentsOf(grant, rows),
  ]);
  return rows.flatMap((row) => {
    const mine = new Set(on.flatMap((one) => (one.proposalId === row.id ? one.screenId : [])));
    const shown = screens.filter((screen) => mine.has(screen.id));
    return toDecisionDTO(row, shown, links) ?? [];
  });
}

/** What a screen becomes once a proposal is kept, and what it was before any was. */
interface Laid {
  html: string;
  before: Omit<Kept, "keptSha256" | "proposalId" | "targetScreenId" | "sectionId">;
  /** Bytes the store holds already for a proposal: its base. */
  held: boolean;
}

/** What each screen of a proposal shows of it, which is what keeping it writes. */
async function laidOn(
  grant: Grant,
  row: ProposalRow,
  mine: readonly { on: ProposalScreenRow; screen: ScreenRow }[],
  kept: readonly Kept[],
  overwrite: boolean,
): Promise<Map<ScreenRow, Laid>> {
  const all = (await differencesOf(grant, [row.id])).get(row.id);
  if (!all) throw proposalGone();
  const laid = await Promise.all(
    mine.map(async ({ on, screen }): Promise<[ScreenRow, Laid]> => {
      const { key, versions, bytes } = groundIn(screen, on, row, kept);
      const difference = partOf(all, screen.id);
      const { html, over } = on.fileKey
        ? {
            html: applied(await readHtml(grant, on.fileKey), difference).html,
            over: !versions.includes(on.baseSha256),
          }
        : await shownOn(
            await readHtml(grant, key),
            () => readHtml(grant, on.baseKey),
            difference,
          ).then((shown) => ({ html: shown.html, over: shown.on === "base" }));
      if (over && !overwrite)
        throw new AppError(
          `${screen.path} was written since this proposal was, and keeping it would write over that: write the proposal again on what the screen is now, or send \`overwrite\``,
          "CONFLICT",
        );
      // Kept again on what it left itself, it still gives back what was there before the first time.
      const own = kept.find(
        (one) =>
          one.proposalId === row.id &&
          one.screenId === screen.id &&
          versionsOf(screen).includes(one.keptSha256),
      );
      const before = {
        screenId: screen.id,
        beforeKey: own?.beforeKey ?? key,
        beforeVersions: own?.beforeVersions ?? [...versions],
        beforeBytes: own?.beforeBytes ?? bytes,
      };
      return [screen, { html, before, held: own !== undefined || key === on.baseKey }];
    }),
  );
  return new Map(laid);
}

/**
 * PRP-10 to PRP-13: what a person decides of a proposal, by hand or handed on by their agent. Kept,
 * what it shows is written in its screens as any version is, and the others behind the same place
 * are discarded; a proposal kept no more gives each screen still as it left it what it was before.
 */
export async function decideProposal(
  caller: Caller,
  id: string,
  ifMatch: IfMatch,
  { state, reason, said, overwrite }: DecideProposalInput,
): Promise<ProposalDTO> {
  const { grant } = caller;
  const { row, board } = await requireProposal(caller, id, "edit");
  if (caller.agent && said === undefined)
    throw refused(
      "A person decides: hand on what yours told you, their words in `said`, or leave it open",
    );
  checkRevision(ifMatch, row.revision);
  const on = await screensOfProposals(grant, [id]);
  const target = targetOf(row);
  const shown = await screensById(grant, [...new Set(on.map((one) => one.screenId))]);
  if (shown.length === 0) throw proposalGone();

  const keeps = state === "kept" && row.state !== "kept";
  const behindIt = keeps || state !== "kept" ? await keptBehind(grant, target) : [];
  // One written again since it was kept is open, and its screens still hold what it was (PRP-08).
  const leaves = state !== "kept" && behindIt.some(({ left }) => left.proposalId === id);
  const keptHere = keeps || leaves ? behindIt : [];
  const mine = on.flatMap((one) => {
    const screen = shown.find(({ id: screenId }) => screenId === one.screenId);
    return screen ? [{ on: one, screen }] : [];
  });
  const laid = keeps
    ? await laidOn(
        grant,
        row,
        mine,
        keptHere.map(({ left }) => left),
        overwrite,
      )
    : new Map<ScreenRow, Laid>();
  const rewrites = new Map<ScreenRow, string>();
  // A screen given back what it was goes by the other SHA-256s that named it: the others stand on it.
  const same = new Map<string, readonly string[]>();
  const written = new Set([...laid.keys()].map((screen) => screen.id));
  for (const { left, screen } of keptHere) {
    if (written.has(screen.id) || !versionsOf(screen).includes(left.keptSha256)) continue;
    rewrites.set(screen, await readHtml(grant, left.beforeKey));
    same.set(screen.path, left.beforeVersions.slice(1));
  }
  for (const [screen, { html }] of laid) rewrites.set(screen, html);
  // What a screen was is kept beside what it becomes, and counts as a base does.
  const bytes = [...laid.values()].reduce(
    (sum, { before, held }) => sum + (held ? 0 : before.beforeBytes),
    0,
  );
  await assertRoomFor(grant, bytes);

  const decision: Decision =
    state === "open"
      ? OPEN
      : {
          state,
          decidedAt: new Date(),
          decidedByUserId: caller.user.id,
          decidedThroughAgentLinkId: caller.agent?.linkId ?? null,
          decisionReason: reason,
          decisionSaid: caller.agent ? (said ?? null) : null,
        };
  const record = async (files: readonly { path: string; sha256: string }[], tx: Tx) => {
    const behind = await lockBehind(grant, target, tx);
    const now = behind.find((one) => one.id === id);
    if (!now) throw proposalGone();
    checkRevision(ifMatch, now.revision);
    await assertWithinBounds(grant, bytes, 0, tx);
    const others = behind.filter((one) => one.id !== id && one.state !== "discarded");
    if (keeps) {
      const ids = others.map((one) => one.id);
      await clearKept(grant, ids, tx);
      await setDecision(grant, ids, { ...decision, state: "discarded", decisionReason: "" }, tx);
    }
    if (leaves) await clearKept(grant, [id], tx);
    await setDecision(grant, [id], decision, tx);
    for (const [screen, { before }] of laid) {
      const file = files.find((one) => one.path === screen.path);
      if (file) await setKept(grant, id, { ...before, keptSha256: file.sha256 }, tx);
    }
    await recordAudit({ ...auditOf(caller, board, row), action: ACTIONS[state] }, tx);
  };
  if (rewrites.size === 0) await withTransaction((tx) => record([], tx));
  else await writeScreens(caller, board, rewrites, same, record);
  return proposalDTO(caller, board, id);
}

const ACTIONS = {
  open: "proposal.reopened",
  kept: "proposal.kept",
  discarded: "proposal.discarded",
} as const;

/** What the proposal kept behind a place made of its screens, each as it is now. */
async function keptBehind(
  grant: Grant,
  target: Target,
): Promise<{ left: Kept; screen: ScreenRow }[]> {
  const kept = await keptOn(grant, target);
  const screens = await screensById(
    grant,
    kept.map((left) => left.screenId),
  );
  return kept.flatMap((left) => {
    const screen = screens.find((one) => one.id === left.screenId);
    return screen ? [{ left, screen }] : [];
  });
}

/** Screens written as any version is, each still the file it was read as. */
async function writeScreens(
  caller: Caller,
  board: BoardRow,
  rewrites: ReadonlyMap<ScreenRow, string>,
  same: ReadonlyMap<string, readonly string[]>,
  record: (files: readonly { path: string; sha256: string }[], tx: Tx) => Promise<void>,
): Promise<void> {
  const { sheet } = await readPaths(caller, board, new Set());
  const files = await Promise.all(
    [...rewrites.keys()].map(async (screen) => {
      const text = await readHtml(caller.grant, screen.fileKey);
      return [screen.path, { text, sha256: screen.fileSha256 }] as const;
    }),
  );
  await storeRewrites(
    caller,
    { board, files: new Map(files), sheet },
    new Map([...rewrites].map(([screen, html]) => [screen.path, html])),
    { alone: false, same },
    record,
  );
}
