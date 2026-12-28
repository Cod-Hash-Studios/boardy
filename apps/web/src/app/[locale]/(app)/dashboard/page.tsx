import { recentBoardsQuery } from "@app/data/modules/boards/queries";
import { organizationsKeys } from "@app/data/modules/organizations/keys";
import { receivedInvitationsQuery } from "@app/data/modules/organizations/queries";
import { projectsQuery } from "@app/data/modules/projects/queries";
import { ORGANIZATION_HEADER, ORGANIZATION_PARAM } from "@app/types";
import type { TargetKind } from "@app/types/modules/access/enums";
import { GUEST_ROLE } from "@app/types/modules/auth/enums";
import { may } from "@app/utils/permissions";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { picturesOf } from "@/components/references/picture";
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
import {
  getServerLanding,
  getServerLibrary,
  getServerSession,
  getServerStart,
} from "@/lib/auth/session";
import {
  getServerActiveOrganization,
  getServerReceivedInvitations,
} from "@/modules/organizations/server";
import { inTheApp } from "@/modules/start/lib/system";
import { DashboardContent } from "./_components/dashboard-content";
import { Home } from "./_components/home";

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

/** The library's pictures at hand on the home. */
const SHELF = 8;

/**
 * The organization's home: what to make next, for who may make something (STA-28). Who may not is led
 * to its recent boards (BRD-49), to its first project while none has a board, or told that none is
 * there yet (PRJ-01). The `(app)` layout already hydrates the profile. No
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
  const [organizationId, named, session] = await Promise.all([
    getServerOrganization(),
    getNamedOrganization(),
    forwardedHeaders(),
  ]);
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
  const [user, organization] = await Promise.all([
    getServerSession(),
    getServerActiveOrganization(organizationId, session).catch(() => null),
  ]);
  const role = organization?.members.find((one) => one.userId === user?.id)?.role;
  const received = () => getServerReceivedInvitations(session);
  // STA-28: who may make something is asked what, with or without a board.
  if (may("createProject", role)) {
    // STA-12, STA-14: the app picks up the start that sent the person to it. A browser never forces one.
    const isInApp = inTheApp((await headers()).get("user-agent") ?? "");
    const start = isInApp && !named ? await getServerStart() : null;
    if (start && start.step !== "references") {
      redirect({ href: "/start", locale });
      return null;
    }
    const [cards, state] = await Promise.all([
      getServerLibrary(organizationId, { limit: SHELF, device: "computer" }),
      prefetch((queryClient, options) => {
        queryClient.setQueryData(organizationsKeys.active(organizationId), organization);
        return Promise.all([
          queryClient.prefetchQuery(recentBoardsQuery(organizationId, options)),
          queryClient.prefetchQuery(projectsQuery(organizationId, options)),
          // So an invitation waiting shows with the page, not after it.
          queryClient.prefetchQuery(receivedInvitationsQuery(received)),
        ]);
      }),
    ]);
    return (
      <InOrganization id={organizationId}>
        <Prefetched state={state}>
          <Home shelf={picturesOf(cards)} />
        </Prefetched>
      </InOrganization>
    );
  }
  const recents = {
    pathname: "/recents",
    query: { [ORGANIZATION_PARAM]: organizationId },
  } as const;
  const sent = { ...session, [ORGANIZATION_HEADER]: organizationId };
  const [boards, projects] = await Promise.all([
    fetchApi("GET /api/v1/recent-boards", sent),
    fetchApi("GET /api/v1/projects", sent),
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
  // A guest with nothing open in an organization that is not their only one: Recents says so.
  if (role === GUEST_ROLE) {
    redirect({ href: recents, locale });
    return null;
  }
  const state = await prefetch(async (queryClient) => {
    if (organization)
      queryClient.setQueryData(organizationsKeys.active(organizationId), organization);
    await queryClient.prefetchQuery(receivedInvitationsQuery(received));
  });

  return (
    <InOrganization id={organizationId}>
      <Prefetched state={state}>
        <DashboardContent />
      </Prefetched>
    </InOrganization>
  );
}
