import type { ProposalDetailDTO, ProposalDTO } from "@app/types/modules/proposals/dto";
import type { ProposalState } from "@app/types/modules/proposals/enums";
import type { ChangeProposalInput, CreateProposalInput } from "@app/types/modules/proposals/inputs";
import { PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { AppError, notFound } from "../../../common/errors";
import { checkRevision, type IfMatch } from "../../../common/revision";
import { type Grant, type Tx, withTransaction } from "../../../db/tenant";
import { recordAudit } from "../../audit";
import type { Caller } from "../../auth";
import { type BoardRow, boardGone, lockBoard, lockPage, requireBoard } from "../../boards";
import {
  assertRoomFor,
  assertWithinBounds,
  boundedText,
  fileChanged,
  lockScreensOfBoard,
  namesVersion,
  readHtml,
  type ScreenRow,
  screensById,
  screensOfBoard,
  screensOfSection,
  spendSent,
  storeFile,
  storeIds,
  versionsOf,
} from "../../screens";
import {
  deleteProposalRow,
  deleteProposalScreens,
  differencesOf,
  insertProposal,
  insertProposalScreens,
  keptOn,
  lettersBehind,
  listedProposals,
  lockProposal,
  type ProposalRow,
  type ProposalScreenValues,
  type ProposalValues,
  rewriteProposal,
  setKept,
  type Target,
} from "../queries";
import { drafted, refused, weightOf } from "../write";
import {
  auditOf,
  proposalDTO,
  proposalDTOs,
  proposalGone,
  requireProposal,
  targetOf,
} from "./common";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** PRP-01: a board's proposals, for who may look at it. */
export async function listProposals(
  caller: Caller,
  boardId: string,
  state?: ProposalState,
): Promise<ProposalDTO[]> {
  const { board } = await requireBoard(caller, boardId, "view");
  return proposalDTOs(caller, board, await listedProposals(caller.grant, { boardId, state }));
}

export async function getProposal(caller: Caller, id: string): Promise<ProposalDetailDTO> {
  const { board } = await requireProposal(caller, id, "view");
  const [dto, differences] = await Promise.all([
    proposalDTO(caller, board, id),
    differencesOf(caller.grant, [id]),
  ]);
  const difference = differences.get(id);
  if (!difference) throw proposalGone();
  return { ...dto, difference };
}

/** The screens a proposal stands behind: one, or those of a section of the board. */
export async function screensBehind(
  grant: Grant,
  board: BoardRow,
  target: { path: string } | Target,
): Promise<{ target: Target; screens: readonly ScreenRow[] }> {
  if ("sectionId" in target) {
    const held = await screensOfSection(grant, target.sectionId);
    const screens = held?.screens.filter((screen) => screen.boardId === board.id) ?? [];
    if (screens.length === 0)
      throw notFound("No such section with screens on this board", "SECTION_NOT_FOUND");
    return { target, screens };
  }
  const screens =
    "path" in target
      ? await screensOfBoard(grant, board.id, undefined, [target.path])
      : await screensById(grant, [target.screenId]);
  const screen = screens.find((one) => one.boardId === board.id);
  if (!screen) throw notFound("No such screen on this board", "SCREEN_NOT_FOUND");
  return { target: { screenId: screen.id }, screens: [screen] };
}

export interface Prepared {
  values: ProposalValues;
  /** The screens it changes, as they were read. */
  read: readonly ScreenRow[];
  on: ProposalScreenValues[];
  /** What it adds to the organization's files, at most. */
  bytes: number;
  /** The ids its elements were given, written in their screens as the proposal is. */
  ids: { row: ScreenRow; write: (held: ScreenRow, tx: Tx) => Promise<void> }[];
}

/** What is sent judged against the screens as they are, then stored: nothing is written yet. */
async function prepared(
  caller: Caller,
  screens: readonly ScreenRow[],
  input: ChangeProposalInput,
  /** Refuses the screens it changes, before anything is stored. */
  judge: (read: readonly ScreenRow[]) => void = () => undefined,
): Promise<Prepared> {
  const { grant } = caller;
  const { mood, base = {} } = input;
  const [only] = screens;
  const alone = screens.length === 1 ? only : undefined;
  const byPath = new Map(screens.map((row) => [row.path, row]));
  const named = [...input.layout, ...input.content].map(({ screen }) => {
    const row = screen === undefined ? alone : byPath.get(screen);
    if (row) return row;
    throw screen === undefined
      ? refused("Name the `screen` of each change: the section holds several")
      : notFound(`No such screen behind this proposal: ${screen}`, "SCREEN_NOT_FOUND");
  });
  const read = Object.keys(mood).length > 0 ? screens : [...new Set(named)];
  if (read.length === 0)
    throw refused("A proposal changes something: `mood`, `layout` or `content`");
  if (read.length > PROPOSAL_LIMITS.screens)
    throw refused(`A proposal changes ${PROPOSAL_LIMITS.screens} screens at most`);
  judge(read);
  for (const [path, sha256] of Object.entries(base)) {
    const row = byPath.get(path);
    if (row && !namesVersion(row, sha256)) throw fileChanged(path);
  }

  const drafts = await Promise.all(
    read.map(async (row) => {
      const html = await readHtml(grant, row.fileKey);
      const mine = <T extends { screen?: string | undefined }>(all: readonly T[]) =>
        all.filter(({ screen }) => (screen === undefined ? row === alone : screen === row.path));
      const draft = drafted(row.path, html, {
        layout: mine(input.layout),
        content: mine(input.content),
      });
      const file = draft.file === null ? null : boundedText(draft.file, SCREEN_LIMITS.htmlBytes);
      return { row, draft, file, given: draft.base === html ? null : draft.base };
    }),
  );
  const difference = {
    mood,
    layout: drafts.flatMap(({ row, draft }) =>
      draft.layout.map((one) => ({ screenId: row.id, ...one })),
    ),
    content: drafts.flatMap(({ row, draft }) =>
      draft.content.map((one) => ({ screenId: row.id, ...one })),
    ),
  };
  const sizeBytes = weightOf(difference);

  const files = drafts.flatMap(({ file }) => file ?? []);
  const sent = files.reduce((all, file) => all + file.byteLength, sizeBytes);
  const bytes = drafts.reduce(
    (all, { row, given }) => all + (given === null ? row.sizeBytes : Buffer.byteLength(given)),
    sent,
  );
  await assertRoomFor(grant, bytes);
  await spendSent(caller, sent, files.length + 1);
  const ids: Prepared["ids"] = [];
  const on: ProposalScreenValues[] = [];
  for (const { row, draft, file, given } of drafts) {
    const written = given === null ? null : await storeIds(grant, row, given);
    if (written) ids.push({ row, write: written.write });
    const whole = file && (await storeFile(grant, "screens.file", file, "text/html"));
    on.push({
      screenId: row.id,
      baseKey: written?.file.key ?? row.fileKey,
      baseSha256: written?.file.sha256 ?? row.fileSha256,
      baseBytes: written?.file.bytes ?? row.sizeBytes,
      fileKey: whole?.key ?? null,
      fileBytes: whole?.bytes ?? 0,
      elements: draft.elements,
    });
  }
  const { name, note } = input;
  return { values: { name, note, difference, sizeBytes, mixedFrom: null }, read, on, bytes, ids };
}

/**
 * The board held, then the screens a proposal was written against, each still the file it was read
 * as; their elements' ids are then written.
 */
export async function holdRead(
  grant: Grant,
  board: BoardRow,
  { read, ids, bytes }: Pick<Prepared, "read" | "ids" | "bytes">,
  tx: Tx,
) {
  if (!(await lockBoard(grant, board.id, tx))) throw boardGone();
  for (const id of [...new Set(read.map((row) => row.pageId))].sort())
    await lockPage(grant, id, tx);
  await lockScreensOfBoard(grant, board.id, [], tx);
  const now = new Map(
    (
      await screensById(
        grant,
        read.map((row) => row.id),
        tx,
      )
    ).map((row) => [row.id, row]),
  );
  for (const row of read)
    if (now.get(row.id)?.fileSha256 !== row.fileSha256) throw fileChanged(row.path);
  await assertWithinBounds(grant, bytes, 0, tx);
  for (const { row, write } of ids) {
    const held = now.get(row.id);
    if (held) await write(held, tx);
  }
}

const authorOf = (caller: Caller) => ({
  authorUserId: caller.user.id,
  authorAgentLinkId: caller.agent?.linkId ?? null,
});

/** PRP-02: a proposal behind a screen or a section, under the first letter free there. */
export async function createProposal(
  caller: Caller,
  boardId: string,
  { screen, section, ...input }: CreateProposalInput,
): Promise<ProposalDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "edit");
  const { target, screens } = await screensBehind(
    grant,
    board,
    section === undefined ? { path: screen ?? "" } : { sectionId: section },
  );
  const made = await prepared(caller, screens, input);
  return withTransaction(async (tx) => {
    await holdRead(grant, board, made, tx);
    return insertUnderLetter(caller, board, target, made, tx);
  });
}

/** A proposal written under the first letter free behind its place, whose board is held. */
export async function insertUnderLetter(
  caller: Caller,
  board: BoardRow,
  target: Target,
  { values, on }: Pick<Prepared, "values" | "on">,
  tx: Tx,
): Promise<ProposalDTO> {
  const { grant } = caller;
  const taken = await lettersBehind(grant, target, tx);
  const letter = [...LETTERS].find((one) => !taken.has(one));
  if (!letter)
    throw new AppError(
      `${PROPOSAL_LIMITS.perTarget} proposals stand here already: a person deletes one first`,
      "CONFLICT",
    );
  const id = await insertProposal(
    grant,
    { ...values, ...target, ...authorOf(caller), boardId: board.id, letter },
    tx,
  );
  await insertProposalScreens(grant, id, on, tx);
  await recordAudit(
    {
      ...auditOf(caller, board, { letter, name: values.name }),
      action: "proposal.created",
    },
    tx,
  );
  return proposalDTO(caller, board, id, tx);
}

/** PRP-08: written again whole, against its screens as they are now; one decided is open again. */
export async function changeProposal(
  caller: Caller,
  id: string,
  ifMatch: IfMatch,
  input: ChangeProposalInput,
): Promise<ProposalDTO> {
  const { grant } = caller;
  const { row, board } = await requireProposal(caller, id, "edit");
  checkRevision(ifMatch, row.revision);
  const { screens } = await screensBehind(grant, board, targetOf(row));
  // What its screens were before it was kept: a decision taken since moves the revision.
  const left = (await keptOn(grant, targetOf(row))).filter((one) => one.proposalId === id);
  const made = await prepared(caller, screens, input, (read) => {
    const dropped = screens.find(
      (screen) =>
        !read.includes(screen) &&
        left.some(
          (one) => one.screenId === screen.id && versionsOf(screen).includes(one.keptSha256),
        ),
    );
    if (dropped)
      throw new AppError(
        `This proposal is kept on ${dropped.path}, which it no longer changes: change that screen too, or have a person take the decision back first`,
        "CONFLICT",
      );
  });
  return withTransaction(async (tx) => {
    await holdRead(grant, board, made, tx);
    const { letter } = await held(grant, id, ifMatch, tx);
    await rewriteProposal(grant, id, { ...made.values, ...authorOf(caller) }, tx);
    await deleteProposalScreens(grant, id, tx);
    await insertProposalScreens(grant, id, made.on, tx);
    for (const { screenId, keptSha256, beforeKey, beforeVersions, beforeBytes } of left)
      await setKept(
        grant,
        id,
        { screenId, keptSha256, beforeKey, beforeVersions, beforeBytes },
        tx,
      );
    await recordAudit(
      {
        ...auditOf(caller, board, { letter, name: input.name }),
        action: "proposal.changed",
      },
      tx,
    );
    return proposalDTO(caller, board, id, tx);
  });
}

/** The proposal held for its change, as the caller read it. */
async function held(grant: Grant, id: string, ifMatch: IfMatch, tx: Tx): Promise<ProposalRow> {
  const row = await lockProposal(grant, id, tx);
  if (!row) throw proposalGone();
  checkRevision(ifMatch, row.revision);
  return row;
}

/** PRP-09: deleted for good by a person, its letter and its files freed. */
export async function deleteProposal(caller: Caller, id: string, ifMatch: IfMatch): Promise<void> {
  const { grant } = caller;
  const { board } = await requireProposal(caller, id, "edit");
  await withTransaction(async (tx) => {
    const row = await held(grant, id, ifMatch, tx);
    await deleteProposalRow(grant, id, tx);
    await recordAudit({ ...auditOf(caller, board, row), action: "proposal.deleted" }, tx);
  });
}
