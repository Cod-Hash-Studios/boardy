import type { OrganizationDTO } from "@app/types/modules/organizations/dto";
import { type ApiRequestOptions, call, type MadeIn, writeOptions } from "../../api-client";
import { base64Of } from "../../base64";

/** Members and invitations come from Better Auth instead. */
export async function getOrganization(options: MadeIn): Promise<OrganizationDTO> {
  const { data } = await call("GET /api/v1/organization", {}, options);
  return data;
}

export async function renameOrganization(
  name: string,
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<OrganizationDTO> {
  const { data } = await call(
    "PATCH /api/v1/organization",
    { body: { name } },
    writeOptions({ revision, organization }, options),
  );
  return data;
}

/** The organization's logo: a small picture, sent in base64 against the revision read. */
export async function setOrganizationLogo(
  picture: Blob,
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<OrganizationDTO> {
  const { data } = await call(
    "PUT /api/v1/organization/logo",
    { body: { mediaType: picture.type, data: await base64Of(picture) } },
    writeOptions({ revision, organization }, options),
  );
  return data;
}

export async function removeOrganizationLogo(
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<OrganizationDTO> {
  const { data } = await call(
    "DELETE /api/v1/organization/logo",
    {},
    writeOptions({ revision, organization }, options),
  );
  return data;
}
