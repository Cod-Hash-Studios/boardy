import { organizationsKeys } from "@app/data/modules/organizations/keys";
import { receivedInvitationsQuery } from "@app/data/modules/organizations/queries";
import { ORGANIZATION_HEADER, ORGANIZATION_PARAM } from "@app/types";
import type { TargetKind } from "@app/types/modules/access/enums";
import { GUEST_ROLE } from "@app/types/modules/auth/enums";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { InOrganization } from "@/components/shown-organization";
import { redirect } from "@/i18n/navigation";
import { prefetch } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { ApiUnavailableError, fetchApi, forwardedHeaders } from "@/lib/api/server";
import {
  getNamedOrganization,
  getServerOrganization,
  getServerPlace,
} from "@/lib/auth/organization";
import { getServerLanding, getServerSession, getServerStart } from "@/lib/auth/session";
import {
  getServerActiveOrganization,
  getServerReceivedInvitations,
} from "@/modules/organizations/server";
import { DashboardContent } from "./_components/dashboard-content";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "dashboard" });
  return { title: t("title") };
}

const homeOf = (kind: TargetKind, id: string) =>
  kind === "board"
    ? ({ pathname: "/boards/[boardId]", params: { boardId: id } } as const)
    : ({ pathname: "/projects/[projectId]", params: { projectId: id } } as const);

/**
 * The organization's home: its recent boards (BRD-49), or its first project's while none has a
 * board; with no project, PRJ-01's empty state. The `(app)` layout already hydrates the profile. No
 * `loading.tsx` here: it would flush a 200, and the redirect, made then by the browser, would show
 * the next page's skeleton twice.
 */
export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const landing = await getServerLanding();
  // Reached by a client navigation the layout does not run again: a guest who just left their last
  // share (SHR-09) has nothing open, whatever their session still names.
  if (landing?.kind === "nothing-open") {
    redirect({ href: "/nothing-open", locale });
    return null;
  }
  const [organizationId, named, session, start] = await Promise.all([
    getServerOrganization(),
    getNamedOrganization(),
    forwardedHeaders(),
    getServerStart(),
  ]);
  // STA-14: a start that goes on opens where it was left, until it ends. The home of an
  // organization asked for by name is its own.
  if (start && !named) {
    redirect({ href: "/start", locale });
    return null;
  }
  // AUTH-10 and SHR-02: a guest lands on what was shared with them last, whichever organization
  // holds it, while it is open to them. The home of an organization asked for by name is its own.
  const shared =
    !named && landing?.id && (landing.kind === "board" || landing.kind === "project")
      ? { kind: landing.kind, id: landing.id }
      : null;
  if (shared && (await getServerPlace(shared.kind, shared.id))) {
    redirect({ href: homeOf(shared.kind, shared.id), locale });
    return null;
  }
  // None is theirs yet: the layout, rendered again, makes one active (`ResumeOrganization`).
  if (!organizationId || !session) return null;
  const recents = {
    pathname: "/recents",
    query: { [ORGANIZATION_PARAM]: organizationId },
  } as const;
  const headers = { ...session, [ORGANIZATION_HEADER]: organizationId };
  const [boards, projects] = await Promise.all([
    fetchApi("GET /api/v1/recent-boards", headers),
    fetchApi("GET /api/v1/projects", headers),
  ]);
  // An API that fails is the error page, never "no project yet".
  for (const answer of [boards, projects])
    if (!answer.ok && answer.status >= 500) throw new ApiUnavailableError(answer.status);
  if (boards.ok && boards.body.data.length > 0) {
    redirect({ href: recents, locale });
    return null;
  }
  const first = projects.ok ? projects.body.data[0]?.id : undefined;
  if (first) {
    redirect({ href: homeOf("project", first), locale });
    return null;
  }
  // A guest whose shared projects or boards all went has nothing open here.
  if (shared) {
    redirect({ href: "/nothing-open", locale });
    return null;
  }
  const [user, organization] = await Promise.all([
    getServerSession(),
    getServerActiveOrganization(organizationId, session).catch(() => null),
  ]);
  // A guest with nothing open in an organization that is not their only one: Recents says so.
  if (organization?.members.find((one) => one.userId === user?.id)?.role === GUEST_ROLE) {
    redirect({ href: recents, locale });
    return null;
  }
  const state = await prefetch(async (queryClient, options) => {
    if (organization)
      queryClient.setQueryData(organizationsKeys.active(organizationId), organization);
    // So an invitation waiting shows with the page, not after it.
    await queryClient.prefetchQuery(
      receivedInvitationsQuery(() => getServerReceivedInvitations(options.headers ?? {})),
    );
  });

  return (
    <InOrganization id={organizationId}>
      <Prefetched state={state}>
        <DashboardContent />
      </Prefetched>
    </InOrganization>
  );
}
