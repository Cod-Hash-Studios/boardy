import type { ProposalDecisionDTO, ProposalDTO } from "@app/types/modules/proposals/dto";
import { boardFileUrl, type ScreenRow } from "../screens";
import type { DecidedProposal, ListedProposal, OpinionRow, ProposalScreenRow } from "./queries";
import { isStale, pageFile } from "./work";

type Links = ReadonlyMap<string, string>;

const agentIn = (links: Links, id: string | null) => (id === null ? null : (links.get(id) ?? null));

function decisionOf(row: DecidedProposal, links: Links): ProposalDTO["decision"] {
  if (row.decidedAt === null) return null;
  return {
    reason: row.decisionReason ?? "",
    by: {
      id: row.decidedByUserId,
      name: row.decidedByUserId === null ? null : row.deciderName || row.deciderEmail,
      agent: agentIn(links, row.decidedThroughAgentLinkId),
    },
    said: row.decisionSaid,
    at: row.decidedAt.toISOString(),
  };
}

/** A decision as a board's list of them says it, on the screens it still shows. */
export function toDecisionDTO(
  row: DecidedProposal,
  screens: readonly ScreenRow[],
  links: Links,
): ProposalDecisionDTO | null {
  const decision = decisionOf(row, links);
  if (!decision || screens.length === 0) return null;
  const { id, screenId, sectionId, letter, name, state, revision } = row;
  const on = screens.map((screen) => ({ id: screen.id, path: screen.path, title: screen.title }));
  return { id, screenId, sectionId, letter, name, state, revision, decision, screens: on };
}

export function toProposalDTO(
  row: ListedProposal,
  shown: readonly {
    screen: ScreenRow;
    on: ProposalScreenRow;
    changed: boolean;
    lost: readonly string[];
  }[],
  {
    links,
    token,
    opinions,
    inPlace,
  }: { links: Links; token: string; opinions: readonly OpinionRow[]; inPlace: boolean },
): ProposalDTO {
  return {
    id: row.id,
    boardId: row.boardId,
    screenId: row.screenId,
    sectionId: row.sectionId,
    letter: row.letter,
    name: row.name,
    note: row.note,
    state: row.state,
    author: {
      id: row.authorUserId,
      name: row.authorUserId === null ? null : row.authorName || row.authorEmail,
      agent: agentIn(links, row.authorAgentLinkId),
    },
    decision: decisionOf(row, links),
    layers: {
      mood: row.mood,
      layout: row.layout || shown.some(({ on }) => on.fileKey !== null),
      content: row.content,
    },
    screens: shown.map(({ screen, on, changed, lost }) => ({
      id: screen.id,
      path: screen.path,
      title: screen.title,
      sha256: screen.fileSha256,
      whole: on.fileKey !== null,
      changed,
      lost: on.elements
        .filter(({ id }) => lost.includes(id))
        .map(({ kind, words }) => ({ kind, words })),
      // Another address once the proposal or its screen changed: a frame showing it loads it again.
      url: boardFileUrl(token, pageFile(row, screen)),
    })),
    inPlace,
    mixedFrom: row.mixedFrom,
    opinions: opinions.map((opinion) => ({
      name: opinion.name,
      words: opinion.words,
      stale: isStale(
        opinion,
        row,
        shown.map(({ screen }) => screen),
      ),
      at: opinion.createdAt.toISOString(),
    })),
    createdAt: row.createdAt.toISOString(),
    revision: row.revision,
  };
}
