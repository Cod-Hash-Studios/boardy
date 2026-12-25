import "server-only";
import { type AdminUsersFilters, adminUsersRequest } from "@app/data/modules/users/queries";
import { unwrap } from "@/lib/auth/errors";
import { createServerAuthClient } from "@/lib/auth/server-client";

/** Built from the client hook's helpers, so the prefetch lands on its key. */
export async function getServerUsers(filters: AdminUsersFilters, headers: Record<string, string>) {
  const auth = createServerAuthClient();
  return unwrap(
    await auth.admin.listUsers({ query: adminUsersRequest(filters), fetchOptions: { headers } }),
  );
}
