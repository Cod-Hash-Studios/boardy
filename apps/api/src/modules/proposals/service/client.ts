import { createHash, randomBytes } from "node:crypto";
import type {
  ClientProposalsDTO,
  CreatedProposalLinkDTO,
  ProposalLinkDTO,
} from "@app/types/modules/proposals/dto";
import type {
  CreateProposalLinkInput,
  SendOpinionInput,
} from "@app/types/modules/proposals/inputs";
import { PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import { sameInConstantTime } from "@app/utils/secrets";
import { HOUR, MINUTE, secondsOf } from "@app/utils/time";
import { addressBudgetKey, type ClientAddress } from "../../../common/client-ip";
import { AppError, notFound, rateLimited } from "../../../common/errors";
import { type Grant, withTransaction } from "../../../db/tenant";
import { recordAudit } from "../../audit";
import type { Caller } from "../../auth";
import { type BoardRow, boardGone, findBoard, lockBoard, requireBoard } from "../../boards";
import { projectTarget } from "../../projects";
import { consumeThrottle } from "../../rate-limit";
import { clientFileUrl, type ProposalsOfScreens, type ScreenRow, screensById } from "../../screens";
import {
  countOpenLinks,
  findProposal,
  insertLink,
  linkOpened,
  lockProposal,
  type OpenedLink,
  openLink,
  openLinks,
  opinionsThrough,
  type ProposalLinkRow,
  type ProposalRow,
  proposalsAt,
  revokeLink,
  screenIdsOf,
  setOpinion,
} from "../queries";
import { isStale, shownVersion } from "../work";

/** What one address may read of clients' links in a minute, and say in an hour. */
const READS = { policy: "proposal-link", limit: 60, windowSeconds: secondsOf(MINUTE) };
const WORDS = { policy: "proposal-opinion", limit: 60, windowSeconds: secondsOf(HOUR) };

/** 32 random bytes, 43 characters of an address. */
const mint = () => randomBytes(32).toString("base64url");
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

const linkGone = () => notFound("No such link");

const toLinkDTO = ({
  id,
  name,
  places,
  createdAt,
  expiresAt,
}: ProposalLinkRow): ProposalLinkDTO => ({
  id,
  name,
  places,
  createdAt: createdAt.toISOString(),
  expiresAt: expiresAt.toISOString(),
});

/** The screen or the section a proposal stands behind, as a link names it. */
const placeOf = ({ screenId, sectionId }: ProposalRow) => screenId ?? sectionId ?? "";

/** PRP-19: a board's links still open, for who may share it. */
export async function listProposalLinks(
  caller: Caller,
  boardId: string,
): Promise<ProposalLinkDTO[]> {
  await requireBoard(caller, boardId, "edit");
  return (await openLinks(caller.grant, boardId)).map(toLinkDTO);
}

/** PRP-19: a link for one client to places that have proposals, its token answered this once. */
export async function createProposalLink(
  caller: Caller,
  boardId: string,
  { name, places: asked, days }: CreateProposalLinkInput,
): Promise<CreatedProposalLinkDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "edit");
  const places = [...new Set(asked)];
  const open = (await proposalsAt(grant, boardId, places)).filter((row) => row.state === "open");
  const behind = await screensBehind(
    grant,
    open.map((row) => row.id),
  );
  const held = new Set(open.filter((row) => behind(row.id).length > 0).map(placeOf));
  if (!places.every((place) => held.has(place)))
    throw notFound("No proposal of this board is open behind one of these places");
  const token = mint();
  const link = await withTransaction(async (tx) => {
    if (!(await lockBoard(grant, boardId, tx))) throw boardGone();
    if ((await countOpenLinks(grant, boardId, tx)) >= PROPOSAL_LIMITS.links)
      throw new AppError(
        `${PROPOSAL_LIMITS.links} links are open on this board: take one back first`,
        "CONFLICT",
      );
    const row = await insertLink(
      grant,
      {
        boardId,
        name,
        places,
        tokenHash: hashOf(token),
        createdByUserId: caller.user.id,
        days,
      },
      tx,
    );
    await recordAudit(
      { ...signed(grant, board, name), actor: caller.actor, action: "proposal.link_created" },
      tx,
    );
    return row;
  });
  return { ...toLinkDTO(link), token };
}

const signed = (grant: Grant, board: BoardRow, name: string) =>
  ({
    grant,
    targetType: "board",
    targetId: board.id,
    boards: [board],
    metadata: { name },
  }) as const;

/** PRP-19: taken back, a link opens nothing from then on; what was said through it stays. */
export async function revokeProposalLink(caller: Caller, id: string): Promise<void> {
  const { grant } = caller;
  const link = await openLink(grant, id);
  if (!link) throw linkGone();
  const { board } = await requireBoard(caller, link.boardId, "edit", linkGone);
  await withTransaction(async (tx) => {
    if (!(await revokeLink(grant, id, tx))) throw linkGone();
    await recordAudit(
      { ...signed(grant, board, link.name), actor: caller.actor, action: "proposal.link_revoked" },
      tx,
    );
  });
}

/** A link's board while it is shown: neither it nor its project in the archives. */
async function boardOf({ grant, link }: OpenedLink): Promise<BoardRow | null> {
  const board = await findBoard(grant, link.boardId);
  if (!board || board.archivedAt) return null;
  const project = await projectTarget(grant, board.projectId);
  return project && !project.archived ? board : null;
}

/** What a token opens now; every other answers as none. */
async function opened(token: string) {
  const tokenHash = hashOf(token);
  const found = await linkOpened({ tokenHash });
  if (!found || !sameInConstantTime(found.link.tokenHash, tokenHash)) throw linkGone();
  const board = await boardOf(found);
  if (!board) throw linkGone();
  return { ...found, board };
}

/** The screens each proposal shows, as the board lays them: top to bottom, then left to right. */
async function screensBehind(grant: Grant, ids: readonly string[]) {
  const on = await screenIdsOf(grant, ids);
  const screens = await screensById(grant, [...new Set(on.map((one) => one.screenId))]);
  const byId = new Map(screens.map((screen) => [screen.id, screen]));
  const behind = new Map<string, ScreenRow[]>(ids.map((id) => [id, []]));
  for (const { proposalId, screenId } of on) {
    const screen = byId.get(screenId);
    if (screen) behind.get(proposalId)?.push(screen);
  }
  for (const shown of behind.values())
    shown.sort((one, other) => one.y - other.y || one.x - other.x);
  return (id: string): readonly ScreenRow[] => behind.get(id) ?? [];
}

/** What a link shows of one proposal now, on the screens its board still holds; `null` for nothing. */
async function shownThrough({ grant, link }: OpenedLink, proposal: ProposalRow) {
  if (proposal.boardId !== link.boardId || !link.places.includes(placeOf(proposal))) return null;
  const screens = (await screensBehind(grant, [proposal.id]))(proposal.id);
  return screens.length > 0 ? { screens, version: shownVersion(proposal, screens) } : null;
}

/** PRP-19: the page a link still shows at an address it signed, asked at each file of it. */
export const clientPage: ProposalsOfScreens["clientPage"] = async ({
  linkId,
  proposalId,
  screenId,
}) => {
  const found = await linkOpened({ id: linkId });
  if (!found) return null;
  const proposal = await findProposal(found.grant, proposalId);
  if (proposal?.state !== "open") return null;
  const [board, shown] = await Promise.all([boardOf(found), shownThrough(found, proposal)]);
  const screen = shown?.screens.find(({ id }) => id === screenId);
  if (!board || !shown || !screen) return null;
  const { organizationId } = found.grant;
  const { id: boardId, projectId } = board;
  return { organizationId, boardId, projectId, path: screen.path, version: shown.version };
};

/** PRP-19: the open proposals of a link's places, for whoever holds it. */
export async function clientProposals(
  token: string,
  address: ClientAddress | null,
): Promise<ClientProposalsDTO> {
  const budget = await consumeThrottle(`proposal-link:${addressBudgetKey(address)}`, READS);
  if (!budget.allowed) throw rateLimited("Too many requests", budget.throttled);
  const { grant, link, board } = await opened(token);
  const rows = await proposalsAt(grant, board.id, link.places);
  const [behind, said] = await Promise.all([
    screensBehind(
      grant,
      rows.map((row) => row.id),
    ),
    opinionsThrough(grant, link.id),
  ]);
  return {
    name: link.name,
    places: link.places.flatMap((place) => {
      const mine = rows.filter((row) => placeOf(row) === place && behind(row.id).length > 0);
      const [first] = mine;
      if (!first) return [];
      const open = mine.filter((row) => row.state === "open");
      const opinion = said.find((one) => one.place === place);
      const chosen = open.find((row) => row.id === opinion?.proposalId);
      return [
        {
          id: place,
          title: behind(first.id)[0]?.title ?? "",
          proposals: open.map((row) => ({
            id: row.id,
            name: row.name,
            version: shownVersion(row, behind(row.id)),
            pages: behind(row.id).map((screen) => ({
              id: screen.id,
              title: screen.title,
              w: screen.w,
              h: screen.h,
              url: clientFileUrl(
                { linkId: link.id, proposalId: row.id, screenId: screen.id },
                `${screen.path}?r=${row.writing}.${screen.contentRevision}`,
              ),
            })),
          })),
          opinion:
            opinion && chosen
              ? {
                  proposalId: chosen.id,
                  words: opinion.words,
                  stale: isStale(opinion, chosen, behind(chosen.id)),
                }
              : null,
        },
      ];
    }),
  };
}

/** The proposal an opinion names, while a link shows it as the opinion says; else refused. */
async function looked(
  found: OpenedLink,
  proposal: ProposalRow | null,
  version: string,
): Promise<ProposalRow> {
  const shown = proposal && (await shownThrough(found, proposal));
  if (!shown) throw linkGone();
  if (proposal.state !== "open" || shown.version !== version)
    throw new AppError(
      "This proposal changed since it was looked at: look at it again",
      "CONFLICT",
    );
  return proposal;
}

/** PRP-20: the one a client prefers in a place, over what they said there before. */
export async function sendOpinion(
  { token, proposal: id, version, words }: SendOpinionInput,
  address: ClientAddress | null,
): Promise<void> {
  const budget = await consumeThrottle(`proposal-opinion:${addressBudgetKey(address)}`, WORDS);
  if (!budget.allowed) throw rateLimited("Too many opinions", budget.throttled);
  const { grant, link } = await opened(token);
  // Before the link's own budget, which its holders share: one refused spends nothing of it.
  await looked({ grant, link }, await findProposal(grant, id), version);
  const through = await consumeThrottle(`proposal-opinion-link:${link.id}`, WORDS);
  if (!through.allowed) throw rateLimited("Too many opinions", through.throttled);
  await withTransaction(async (tx) => {
    const held = await lockProposal(grant, id, tx);
    // Read again once the proposal is held, in this transaction: any of it may have closed meanwhile.
    const still = await linkOpened({ id: link.id });
    const board = still && (await boardOf(still));
    if (!board) throw linkGone();
    const row = await looked(still, held, version);
    const opinion = { linkId: link.id, place: placeOf(row), proposalId: id, words, version };
    if (!(await setOpinion(grant, opinion, tx))) return;
    await recordAudit(
      {
        ...signed(grant, board, `${link.name}: ${row.letter}, ${row.name}`),
        actor: null,
        action: "proposal.opinion_sent",
      },
      tx,
    );
  });
}
