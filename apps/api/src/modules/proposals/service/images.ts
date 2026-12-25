import type { ProposalImageQuery } from "@app/types/modules/proposals/inputs";
import type { ImageDTO } from "@app/types/modules/screens/dto";
import { enqueue } from "../../../db/jobs";
import { withTransaction } from "../../../db/tenant";
import type { Caller } from "../../auth";
import { onceDrawn, screensById } from "../../screens";
import { drawProposalImageJob } from "../jobs";
import { imageOfProposal } from "../queries";
import { drawnFrom } from "../work";
import { proposalGone, requireProposal } from "./common";

/**
 * PRP-15: one of a proposal's screens as it shows it, for who looks at it from an agent: in the
 * answer itself once drawn, since no board reads it at an address; its job asked meanwhile.
 */
export const proposalImage = (
  caller: Caller,
  proposalId: string,
  { screen: screenId, size, wait }: ProposalImageQuery,
): Promise<ImageDTO> =>
  onceDrawn(caller.grant, { embed: true, wait }, async () => {
    const { grant } = caller;
    const { row } = await requireProposal(caller, proposalId, "view");
    const [held, [screen]] = await Promise.all([
      imageOfProposal(grant, proposalId, screenId),
      screensById(grant, [screenId]),
    ]);
    if (!held || !screen) throw proposalGone();
    const drawn = held.imageOf === drawnFrom(row, screen, size);
    if (!drawn)
      await withTransaction((tx) =>
        enqueue(drawProposalImageJob, grant, [{ proposalId, screenId, size }], tx),
      );
    return {
      key: drawn ? held.imageKey : null,
      waiting: !drawn,
      image: {
        status: drawn ? "ready" : "drawing",
        url: null,
        mediaType: drawn ? "image/webp" : null,
        width: drawn ? held.imageWidth : null,
        drawnAt: drawn ? (held.imageDrawnAt?.toISOString() ?? null) : null,
        warnings: [],
        faults: [],
        owed: [],
        failure: null,
        failed: [],
      },
    };
  });
