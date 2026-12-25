import "server-only";
import { cache } from "react";
import { forwardedHeaders } from "@/lib/api/server";
import { unwrap } from "@/lib/auth/errors";
import { createServerAuthClient } from "@/lib/auth/server-client";
import { stillPending } from "./received";

/** Organization reads for a Server Component's prefetch, sent with the request's cookie. */

/** Asked for by id, like the browser hook, so the value matches the prefetched key. */
export async function getServerActiveOrganization(
  organizationId: string,
  headers: Record<string, string>,
) {
  const auth = createServerAuthClient();
  return unwrap(
    await auth.organization.getFullOrganization({
      query: { organizationId },
      fetchOptions: { headers },
    }),
  );
}

/** Read once per request: the signed-in area's guard asks whether the address names one of them. */
export const getServerOrganizations = cache(async () => {
  const auth = createServerAuthClient();
  const headers = (await forwardedHeaders()) ?? {};
  return unwrap(await auth.organization.list({ fetchOptions: { headers } }));
});

export async function getServerInvitation(id: string, headers: Record<string, string>) {
  const auth = createServerAuthClient();
  return unwrap(
    await auth.organization.getInvitation({ query: { id }, fetchOptions: { headers } }),
  );
}

export async function getServerReceivedInvitations(headers: Record<string, string>) {
  const auth = createServerAuthClient();
  return stillPending(
    unwrap(await auth.organization.listUserInvitations({ fetchOptions: { headers } })),
  );
}
