import type { ProposalDecisionDTO, ProposalDTO } from "@app/types/modules/proposals/dto";
import { PROPOSAL_STATES } from "@app/types/modules/proposals/enums";
import { z } from "zod";
import { Names } from "./names";
import { oneLine, some } from "./said";
import { type Api, boardAt, nameOrId, ToolRefusal, text, tool } from "./tool";

/** The other ways a screen could be, as an agent writes them and as it is told what became of them. */

/** The proposals one answer names. */
const LISTED = 40;

/** Where a proposal stands: its screens by their paths, some of them when a section holds many. */
const placeOf = (screens: readonly { path: string }[]) =>
  some(
    screens.map((screen) => screen.path),
    3,
  );

const named = ({ letter, name }: { letter: string; name: string }) =>
  `${letter}, "${oneLine(name)}"`;

function proposalLine(proposal: ProposalDTO): string {
  const lost = proposal.screens.flatMap((screen) => screen.lost);
  const changed = proposal.screens.some((screen) => screen.changed);
  return [
    `  ${placeOf(proposal.screens)}: ${named(proposal)}, ${proposal.state} (id: ${proposal.id})`,
    changed ? "its screen was written since" : "",
    lost.length
      ? `lost there: ${lost.map(({ kind, words }) => `${kind}${words && ` "${oneLine(words)}"`}`).join(", ")}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What was decided on a board, the last first, a line each (`context`). */
export async function decisionLines(api: Api, boardId: string): Promise<string[]> {
  const decided = await api.get<ProposalDecisionDTO[]>(`${boardAt(boardId)}/decisions`);
  return decided.map(
    (one) =>
      `  ${one.state === "kept" ? "Kept" : "Discarded"} on ${placeOf(one.screens)}: ${named(one)}${one.decision.reason && `: "${oneLine(one.decision.reason)}"`}`,
  );
}

export const propose = tool({
  name: "propose",
  title: "Propose",
  description:
    "Another way a screen or section could be: only what changes, `mood` its variables. `id` rewrites one, or with `decide` hands on your person's choice, `said` their words. `board` alone lists them.",
  needs: "write_screens",
  input: z.object({
    board: z.uuid().optional(),
    screen: z.string().optional(),
    section: nameOrId.optional(),
    id: z.uuid().optional(),
    name: z.string().optional(),
    note: z.string().optional(),
    mood: z.looseObject({}).optional(),
    content: z.array(z.looseObject({})).optional().describe("{element, text or src}"),
    layout: z.array(z.looseObject({})).optional().describe("{element, html}, or a whole {file}"),
    decide: z.enum(PROPOSAL_STATES).optional(),
    reason: z.string().optional(),
    said: z.string().optional(),
  }),
  run: async ({ board: boardId, section, id, decide, reason, said, ...written }, api) => {
    if (id) {
      const at = `/api/v1/proposals/${id}`;
      const { revision } = await api.get<ProposalDTO>(at);
      const now = decide
        ? await api.send<ProposalDTO>(
            "PUT",
            `${at}/decision`,
            { state: decide, reason, said },
            { revision },
          )
        : await api.send<ProposalDTO>("PUT", at, written, { revision });
      return [text(`${decide ? "Handed on" : "Written again"}:\n${proposalLine(now)}`)];
    }
    if (!boardId || decide) throw new ToolRefusal("Give `board`, or the `id` of a proposal");
    const proposals = `${boardAt(boardId)}/proposals`;
    if (!written.screen && !section) {
      const all = await api.get<ProposalDTO[]>(proposals);
      if (all.length === 0) return [text("No proposal on this board.")];
      // Those to decide of first: they are what an agent writes again or hands a choice on.
      const lines = [
        ...all.filter((one) => one.state === "open"),
        ...all.filter((one) => one.state !== "open"),
      ].map(proposalLine);
      const more = lines.length - LISTED;
      return [
        text([...lines.slice(0, LISTED), ...(more > 0 ? [`and ${more} more`] : [])].join("\n")),
      ];
    }
    const made = await api.send<ProposalDTO>("POST", proposals, {
      ...written,
      section: section && (await new Names(api, boardId).section(section)).id,
    });
    return [text(`Proposed, for your person to decide:\n${proposalLine(made)}`)];
  },
});
