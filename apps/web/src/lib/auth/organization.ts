import "server-only";
import { isUuid } from "@app/types";
import type { TargetKind } from "@app/types/modules/access/enums";
import { cache } from "react";
import { routeOfAddress } from "@/i18n/paths";
import { ApiUnavailableError, fetchApi, forwardedHeaders } from "@/lib/api/server";
import { getRequestPathname, getServerSession } from "@/lib/auth/session";
import { organizationNamed } from "@/lib/organization-address";

const PLACE = {
  project: "GET /api/v1/projects/{id}/organization",
  board: "GET /api/v1/boards/{id}/organization",
} as const satisfies Record<TargetKind, string>;

/**
 * The organization a project or a board is in, or `null` for one that does not exist, or that the
 * person may not open: the API answers both alike. A malformed id is asked of no one.
 */
export const getServerPlace = cache(
  async (kind: TargetKind, id: string): Promise<string | null> => {
    const requestHeaders = await forwardedHeaders();
    if (!requestHeaders || !isUuid(id)) return null;
    const answer = await fetchApi(PLACE[kind], requestHeaders, {}, { id });
    if (answer.ok) return answer.body.data.organizationId;
    if (answer.status >= 500 || answer.status === 429) throw new ApiUnavailableError(answer.status);
    return null;
  },
);

/** What the address asked for names: a project, a board, or an organization (`?org=`). */
async function getRequestRoute() {
  const address = new URL((await getRequestPathname()) ?? "/", "http://address");
  return { route: routeOfAddress(address.pathname), search: address.searchParams };
}

/** The organization the address names itself, which the person may not be in. */
export async function getNamedOrganization(): Promise<string | null> {
  const { route, search } = await getRequestRoute();
  return route && organizationNamed(route.pathname, search);
}

/**
 * The organization a page is rendered in (decision 0039): its project's or its board's, else the one
 * its address names, else the one the session holds.
 */
export const getServerOrganization = cache(async (): Promise<string | null> => {
  const { projectId, boardId } = (await getRequestRoute()).route?.params ?? {};
  const [place, named, user] = await Promise.all([
    boardId ? getServerPlace("board", boardId) : projectId && getServerPlace("project", projectId),
    getNamedOrganization(),
    getServerSession(),
  ]);
  return place || named || (user?.activeOrganizationId ?? null);
});
