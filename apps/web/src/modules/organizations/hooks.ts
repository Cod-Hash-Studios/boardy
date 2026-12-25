"use client";

import { staleAfterWrite } from "@app/data/hooks/keys";
import { useRead } from "@app/data/hooks/read";
import { useModuleWrite, type WriteScope } from "@app/data/hooks/write";
import { organizationsKeys } from "@app/data/modules/organizations/keys";
import {
  activeOrganizationQuery,
  invitationQuery,
  organizationsQuery,
  receivedInvitationsQuery,
} from "@app/data/modules/organizations/queries";
import { projectKeys } from "@app/data/modules/projects/keys";
import { useMe, useOrganizationId } from "@app/data/modules/users/hooks";
import { usersKeys } from "@app/data/modules/users/keys";
import { DEFAULT_ROLE, type OrganizationRole } from "@app/types/modules/auth/enums";
import { organizationRoleOf } from "@app/utils/roles";
import { expectOrganizationGone } from "@/lib/api/client";
import { organization } from "@/lib/auth/client";
import { AuthCallError, unwrap } from "@/lib/auth/errors";
import { stillPending } from "./received";

/**
 * Better Auth owns organization data, so these hooks call the auth client.
 * They still use `@app/data` keys, so invalidation and sign-out clearing work as elsewhere.
 *
 * Every call names the organization its page showed when it was made. Better Auth otherwise falls
 * back to the one the session holds, which may be another tab's: an invitation would land in the
 * wrong organization.
 */

/** Made on a page that shows none any more, a write is refused rather than left to the session's. */
function madeIn({ organization: organizationId }: WriteScope): { organizationId: string } {
  if (!organizationId) throw new AuthCallError({ code: "ORGANIZATION_NOT_FOUND" });
  return { organizationId };
}

export type FullOrganization = NonNullable<
  Awaited<ReturnType<typeof organization.getFullOrganization>>["data"]
>;
export type OrganizationMember = FullOrganization["members"][number];
export type OrganizationInvitation = FullOrganization["invitations"][number];

export function useOrganizations() {
  return useRead({
    ...organizationsQuery(async () => unwrap(await organization.list())),
  });
}

/**
 * The organization the page shows, with members and pending invitations.
 * It stays disabled until the organization is known, or its rows would sit under a placeholder key.
 * The fetcher names its key's organization, so a refetch after a switch cannot store the wrong one.
 */
export function useActiveOrganization() {
  const organizationId = useOrganizationId();
  return useRead({
    ...activeOrganizationQuery(organizationId ?? "", async () =>
      unwrap(
        await organization.getFullOrganization({ query: { organizationId: organizationId ?? "" } }),
      ),
    ),
    enabled: !!organizationId,
  });
}

/** The signed-in person's role for `may()`. It is `undefined` while loading, which `may()` refuses. */
export function useMyRole(): string | undefined {
  const { data: user } = useMe();
  const { data: active } = useActiveOrganization();
  return active?.members.find((member) => member.userId === user?.id)?.role;
}

/** Leaves or deletes an organization, told to the API client first (`expectOrganizationGone()`). */
async function leaving<T>(
  write: WriteScope,
  act: (named: { organizationId: string }) => Promise<T>,
): Promise<T> {
  const named = madeIn(write);
  const failed = expectOrganizationGone(named.organizationId);
  try {
    return await act(named);
  } catch (error) {
    failed();
    throw error;
  }
}

/** The profile too, whose active organization a write can change, and the projects, which count its members. */
const staleAfterOrganizationWrite = () =>
  staleAfterWrite(organizationsKeys.all, usersKeys.profile(), projectKeys.all);

/** What the session holds, and the organizations there are: the page moves by its own address. */
const staleAfterMove = () => [usersKeys.profile(), organizationsKeys.list()];

/**
 * Better Auth's `create` also makes the organization active, in one call.
 * Do not add a `setActive` call: it could fail after the creation, and a retry would duplicate it.
 */
export function useCreateOrganization() {
  return useModuleWrite({
    mutationFn: async (input: { name: string; slug: string }) =>
      unwrap(await organization.create({ ...input, keepCurrentActiveOrganization: false })),
    stale: staleAfterOrganizationWrite,
  });
}

/** The one the session holds: where an address that names none opens, in a tab opened next or later. */
export function useSetActiveOrganization() {
  return useModuleWrite({
    mutationFn: async (organizationId: string) =>
      unwrap(await organization.setActive({ organizationId })),
    stale: staleAfterMove,
  });
}

export function useInviteMember() {
  return useModuleWrite({
    mutationFn: async (input: { email: string; role: OrganizationRole }, write) =>
      unwrap(
        await organization.inviteMember({
          ...madeIn(write),
          email: input.email,
          role: input.role,
        }),
      ),
    stale: staleAfterOrganizationWrite,
  });
}

/** Its email sent again and its expiry counted from now, answered by the API's `before` hook. */
export function useResendInvitation() {
  return useModuleWrite({
    mutationFn: async (invitation: { email: string; role: string | null }, write) => {
      const role = organizationRoleOf(invitation.role);
      return unwrap(
        await organization.inviteMember({
          ...madeIn(write),
          email: invitation.email,
          // The resend keeps the invitation's own role: this one only passes the role check.
          role: role === "unknown" ? DEFAULT_ROLE : role,
          resend: true,
        }),
      );
    },
    stale: staleAfterOrganizationWrite,
  });
}

export function useCancelInvitation() {
  return useModuleWrite({
    mutationFn: async (invitationId: string) =>
      unwrap(await organization.cancelInvitation({ invitationId })),
    stale: staleAfterOrganizationWrite,
  });
}

export function useRemoveMember() {
  return useModuleWrite({
    mutationFn: async (memberId: string, write) =>
      unwrap(await organization.removeMember({ ...madeIn(write), memberIdOrEmail: memberId })),
    stale: staleAfterOrganizationWrite,
  });
}

export function useUpdateMemberRole() {
  return useModuleWrite({
    mutationFn: async (input: { memberId: string; role: OrganizationRole }, write) =>
      unwrap(await organization.updateMemberRole({ ...madeIn(write), ...input })),
    stale: staleAfterOrganizationWrite,
  });
}

export function useLeaveOrganization() {
  return useModuleWrite<void, unknown>({
    mutationFn: (_, write) =>
      leaving(write, async (named) => unwrap(await organization.leave(named))),
    stale: staleAfterMove,
  });
}

/**
 * The organization goes for everyone in it. The list alone is read again: the profile, read now,
 * would take the page from under the form before it says the deletion, which then navigates.
 */
export function useDeleteOrganization() {
  return useModuleWrite<void, unknown>({
    mutationFn: (_, write) =>
      leaving(write, async (named) => unwrap(await organization.delete(named))),
    stale: () => [organizationsKeys.list()],
  });
}

export type ReceivedInvitation = Awaited<ReturnType<typeof listReceived>>[number];

async function listReceived() {
  return stillPending(unwrap(await organization.listUserInvitations()));
}

/** The invitations sent to the person's own address, which they accept or decline where they are. */
export function useReceivedInvitations() {
  return useRead({ ...receivedInvitationsQuery(listReceived) });
}

export function useInvitation(id: string) {
  return useRead({
    ...invitationQuery(id, async () => unwrap(await organization.getInvitation({ query: { id } }))),
    enabled: !!id,
    retry: false,
  });
}

/** Better Auth makes the organization joined the one the session holds. */
export function useAcceptInvitation() {
  return useModuleWrite({
    mutationFn: async (invitationId: string) =>
      unwrap(await organization.acceptInvitation({ invitationId })),
    stale: () => [...staleAfterMove(), organizationsKeys.received()],
  });
}

export function useRejectInvitation() {
  return useModuleWrite({
    mutationFn: async (invitationId: string) =>
      unwrap(await organization.rejectInvitation({ invitationId })),
    stale: staleAfterOrganizationWrite,
  });
}
