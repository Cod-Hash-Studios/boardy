import type {
  EditRequestAnswerDTO,
  LandingDTO,
  LapsedInvitationDTO,
  OnboardingDTO,
  ShareDTO,
  SharesDTO,
} from "@app/types/modules/access/dto";
import type { TargetKind } from "@app/types/modules/access/enums";
import type {
  CreateShareInput,
  EditRequestInput,
  FinishOnboardingInput,
  UpdateShareInput,
} from "@app/types/modules/access/inputs";
import { type ApiRequestOptions, call, type MadeIn, writeOptions } from "../../api-client";

export async function getOnboarding(
  invitationId: string | undefined,
  options: ApiRequestOptions = {},
): Promise<OnboardingDTO> {
  const query = invitationId ? { invitation: invitationId } : {};
  const { data } = await call("GET /api/v1/onboarding", { query }, options);
  return data;
}

export async function getLapsedInvitation(
  id: string,
  options: ApiRequestOptions = {},
): Promise<LapsedInvitationDTO> {
  const { data } = await call("GET /api/v1/lapsed-invitations/{id}", { params: { id } }, options);
  return data;
}

export async function finishOnboarding(
  input: FinishOnboardingInput,
  options: ApiRequestOptions = {},
): Promise<LandingDTO> {
  const { data } = await call("POST /api/v1/onboarding", { body: input }, options);
  return data;
}

export async function listShares(
  kind: TargetKind,
  id: string,
  options: MadeIn,
): Promise<SharesDTO> {
  const { data } =
    kind === "project"
      ? await call("GET /api/v1/projects/{id}/shares", { params: { id } }, options)
      : await call("GET /api/v1/boards/{id}/shares", { params: { id } }, options);
  return data;
}

export async function createShare(input: CreateShareInput, options: MadeIn): Promise<ShareDTO> {
  const { data } = await call("POST /api/v1/shares", { body: input }, options);
  return data;
}

export async function updateShare(
  id: string,
  input: UpdateShareInput,
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<ShareDTO> {
  const { data } = await call(
    "PATCH /api/v1/shares/{id}",
    { params: { id }, body: input },
    writeOptions({ revision, organization }, options),
  );
  return data;
}

export async function withdrawShare(id: string, options: MadeIn): Promise<void> {
  await call("DELETE /api/v1/shares/{id}", { params: { id } }, options);
}

/** SHR-10 to SHR-13: the reader of a public link, signed in, asks to change its board. */
export async function askToEdit(
  input: EditRequestInput,
  options: ApiRequestOptions = {},
): Promise<EditRequestAnswerDTO> {
  const { data } = await call("POST /api/v1/edit-requests", { body: input }, options);
  return data;
}
