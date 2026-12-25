"use client";

import { useRead } from "@app/data/hooks/read";
import { useModuleWrite } from "@app/data/hooks/write";
import { broadcastsKeys } from "@app/data/modules/broadcasts/keys";
import { statsKeys } from "@app/data/modules/stats/keys";
import { usersKeys } from "@app/data/modules/users/keys";
import {
  adminUsersFilters,
  adminUsersQuery,
  adminUsersRequest,
} from "@app/data/modules/users/queries";
import type { UserRole } from "@app/types/modules/auth/enums";
import { keepPreviousData } from "@tanstack/react-query";
import { admin } from "@/lib/auth/client";
import { unwrap } from "@/lib/auth/errors";

/** Platform operator calls through Better Auth's admin plugin, rendered only for `role: admin`. */

export type AdminUserList = NonNullable<Awaited<ReturnType<typeof admin.listUsers>>["data"]>;
export type AdminUser = AdminUserList["users"][number];

export function useAdminUsers(input: Parameters<typeof adminUsersFilters>[0] = {}) {
  // Built by the shared helpers, never inline: the server page prefetches with the same key.
  const filters = adminUsersFilters(input);
  return useRead({
    ...adminUsersQuery(filters, async () =>
      unwrap(await admin.listUsers({ query: adminUsersRequest(filters) })),
    ),
    // Keeps the table on screen while a new term or page loads.
    placeholderData: keepPreviousData,
  });
}

/** Statistics and broadcast audiences count users, so a user write leaves them stale too. */
const staleAfterAdminWrite = () => [usersKeys.lists(), statsKeys.all, broadcastsKeys.all];

export function useBanUser() {
  return useModuleWrite({
    mutationFn: async (input: { userId: string; reason?: string }) =>
      unwrap(await admin.banUser({ userId: input.userId, banReason: input.reason })),
    stale: staleAfterAdminWrite,
  });
}

export function useUnbanUser() {
  return useModuleWrite({
    mutationFn: async (userId: string) => unwrap(await admin.unbanUser({ userId })),
    stale: staleAfterAdminWrite,
  });
}

export function useSetUserRole() {
  return useModuleWrite({
    mutationFn: async (input: { userId: string; role: UserRole }) =>
      unwrap(await admin.setRole(input)),
    stale: staleAfterAdminWrite,
  });
}

/**
 * Better Auth has no bulk ban, so this calls it per user, in turn.
 * A refusal stops the run, and `partial` refetches the list to show whom it reached.
 */
export function useBanUsers() {
  return useModuleWrite({
    mutationFn: async (userIds: readonly string[]) => {
      for (const userId of userIds) unwrap(await admin.banUser({ userId }));
    },
    stale: staleAfterAdminWrite,
    partial: true,
  });
}

export function useUnbanUsers() {
  return useModuleWrite({
    mutationFn: async (userIds: readonly string[]) => {
      for (const userId of userIds) unwrap(await admin.unbanUser({ userId }));
    },
    stale: staleAfterAdminWrite,
    partial: true,
  });
}
