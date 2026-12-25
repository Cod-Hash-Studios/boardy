import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { notFound } from "../../common/errors";
import { checkRevision, type IfMatch } from "../../common/revision";
import { withTransaction } from "../../db/tenant";
import { isOrganizationMember } from "../organizations";
import { toUserProfileDTO } from "./mappers";
import { findProfileRow, lockProfileRow, renameProfileRow } from "./queries";

/**
 * Names the active organization only if the person still belongs to it. The session's id outlives a removal,
 * and returned as-is it would keep a removed member out of onboarding while every call answered 403.
 */
export async function currentProfile(
  userId: string,
  activeOrganizationId: string | null,
): Promise<UserProfileDTO> {
  const row = await findProfileRow(userId);
  if (!row) throw notFound("User not found", "USER_NOT_FOUND");
  return toUserProfileDTO(row, await confirmedOrganization(userId, activeOrganizationId));
}

async function confirmedOrganization(
  userId: string,
  activeOrganizationId: string | null,
): Promise<string | null> {
  return activeOrganizationId && (await isOrganizationMember(userId, activeOrganizationId))
    ? activeOrganizationId
    : null;
}

export interface Renamer {
  userId: string;
  activeOrganizationId: string | null;
  impersonatedBy: string | null;
}

/** The name's only writer: Better Auth's `/update-user` refuses one. `mount()` refuses an impersonating operator first. */
export async function renameAccount(
  renamer: Renamer,
  ifMatch: IfMatch,
  name: string,
): Promise<UserProfileDTO> {
  const row = await withTransaction(async (tx) => {
    const current = await lockProfileRow(renamer.userId, tx);
    if (!current) throw notFound("User not found", "USER_NOT_FOUND");
    checkRevision(ifMatch, current.revision);
    return renameProfileRow(renamer.userId, name, tx);
  });
  return toUserProfileDTO(
    row,
    await confirmedOrganization(renamer.userId, renamer.activeOrganizationId),
  );
}
