import type { BodyOf, QueryOf } from "@app/types";
import type {
  CreatedProposalLinkDTO,
  ProposalDTO,
  ProposalLinkDTO,
  ProposalMixDTO,
} from "@app/types/modules/proposals/dto";
import { type ApiRequestOptions, call, type MadeIn, writeOptions } from "../../api-client";

/** A board's proposals, open or decided, the newest first (PRP-01). */
export async function listProposals(boardId: string, options: MadeIn): Promise<ProposalDTO[]> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/proposals",
    { params: { id: boardId }, query: {} },
    options,
  );
  return data;
}

/** Kept, discarded, or open again (PRP-10, PRP-11). */
export async function decideProposal(
  id: string,
  input: BodyOf<"PUT /api/v1/proposals/{id}/decision">,
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<ProposalDTO> {
  const { data } = await call(
    "PUT /api/v1/proposals/{id}/decision",
    { params: { id }, body: input },
    writeOptions({ revision, organization }, options),
  );
  return data;
}

/** Several proposals of one place mixed, none written yet (PRP-18). */
export async function readMix(
  boardId: string,
  query: QueryOf<"GET /api/v1/boards/{id}/mix">,
  options: MadeIn,
): Promise<ProposalMixDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/mix",
    { params: { id: boardId }, query },
    options,
  );
  return data;
}

/** A mix written as one proposal more (PRP-18). */
export async function createMix(
  boardId: string,
  input: BodyOf<"POST /api/v1/boards/{id}/mixes">,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
): Promise<ProposalDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/mixes",
    { params: { id: boardId }, body: input },
    writeOptions({ idempotencyKey, organization }),
  );
  return data;
}

/** The links a board's clients open (PRP-19). */
export async function listProposalLinks(
  boardId: string,
  options: MadeIn,
): Promise<ProposalLinkDTO[]> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/proposal-links",
    { params: { id: boardId } },
    options,
  );
  return data;
}

/** A client's link, its token told this once (PRP-19). */
export async function createProposalLink(
  boardId: string,
  input: BodyOf<"POST /api/v1/boards/{id}/proposal-links">,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
): Promise<CreatedProposalLinkDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/proposal-links",
    { params: { id: boardId }, body: input },
    writeOptions({ idempotencyKey, organization }),
  );
  return data;
}

export async function revokeProposalLink(
  id: string,
  { organization }: { organization: string | null },
): Promise<void> {
  await call(
    "DELETE /api/v1/proposal-links/{id}",
    { params: { id } },
    writeOptions({ organization }),
  );
}

/** What a client prefers, said through their link, signed out (PRP-20). */
export async function sendOpinion(
  input: BodyOf<"POST /api/v1/public/proposals/opinions">,
): Promise<void> {
  await call("POST /api/v1/public/proposals/opinions", { body: input });
}
