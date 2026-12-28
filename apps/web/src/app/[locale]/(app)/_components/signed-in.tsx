import {
  activeOrganizationQuery,
  organizationsQuery,
} from "@app/data/modules/organizations/queries";
import { seedMeProfile } from "@app/data/modules/users/queries";
import { hasLocale } from "next-intl";
import type { ReactNode } from "react";
import { AnalyticsIdentity } from "@/components/analytics-identity";
import { HostedAgents } from "@/components/hosted-agents";
import { OrganizationScope } from "@/components/organization-scope";
import { ProtectedZone } from "@/components/protected-zone";
import { ShownOrganizationProvider } from "@/components/shown-organization";
import { StoreHydration } from "@/components/store-hydration";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { prefetch } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { getNamedOrganization, getServerOrganization } from "@/lib/auth/organization";
import { getRequestPathname, getServerLanding, getServerSession } from "@/lib/auth/session";
import { hostsAgents, webPushKeys } from "@/lib/push/config";
import { OrganizationAddress } from "@/modules/organizations/components/organization-address";
import { ResumeOrganization } from "@/modules/organizations/components/resume-organization";
import {
  getServerActiveOrganization,
  getServerOrganizations,
} from "@/modules/organizations/server";
import { FullMessages } from "@/providers/full-messages";
import { FullOrganization } from "./full-organization";
import { PushRefresh } from "./push-refresh";

/**
 * The signed-in area's guard and providers, shared by the app's shell (`(app)/layout.tsx`) and the
 * board's full window (`(board)/layout.tsx`), which has no sidebar. Sends an anonymous visitor to
 * login. The organization shown is the address's (`getServerOrganization()`), the session's for an
 * address that names none; with neither, `ResumeOrganization` stands in place of the page and makes
 * their first one active. This guard only picks where the user lands. Next renders the page in
 * parallel, so the API's own checks are what protect the data. `frame` draws around the page: the
 * shell, or nothing.
 */
export async function SignedIn({
  children,
  params,
  frame,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
  frame: (page: ReactNode) => ReactNode;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const user = await getServerSession();

  if (!user) {
    const next = await getRequestPathname();
    redirect({ href: { pathname: "/login", query: next ? { next } : undefined }, locale });
    return null;
  }

  // The onboarding stands before every page until it is finished (ONB-05), and a person with
  // nothing open lands on AUTH-14's page, even with an organization still active in their session
  // that they left, as a guest who leaves their last share does (SHR-09). A guest's project opens
  // through the home (`dashboard/page.tsx`); a board, with `boards`.
  const [landing, organizationId, named, organizations] = await Promise.all([
    getServerLanding(),
    getServerOrganization(),
    getNamedOrganization(),
    // An outage is the prefetch's to report, which asks for them too.
    getServerOrganizations().catch(() => null),
  ]);
  if (landing?.kind === "onboarding") {
    redirect({ href: "/onboarding", locale });
    return null;
  }
  if (landing?.kind === "nothing-open") {
    redirect({ href: "/nothing-open", locale });
    return null;
  }

  // An address kept from an organization left since: the home of one they are in, said by no error.
  if (named && organizations && !organizations.some((one) => one.id === named)) {
    redirect({ href: "/dashboard", locale });
    return null;
  }

  // The guard's profile seeds the cache with no second round trip.
  // The organization list feeds the sidebar's `OrgSwitcher` on every route; the one shown gives the
  // sidebar the person's role, so what they may make is drawn once, with the page.
  const [state, pushKeys, hosted] = await Promise.all([
    prefetch(async (queryClient, options) => {
      seedMeProfile(queryClient, user);
      await Promise.all([
        queryClient.prefetchQuery(organizationsQuery(getServerOrganizations)),
        organizationId
          ? queryClient.prefetchQuery(
              activeOrganizationQuery(organizationId, () =>
                getServerActiveOrganization(organizationId, options.headers ?? {}),
              ),
            )
          : null,
      ]);
    }),
    webPushKeys(),
    hostsAgents(),
  ]);

  return (
    <FullMessages>
      <Prefetched state={state}>
        <ShownOrganizationProvider organizationId={organizationId}>
          <OrganizationAddress>
            <ProtectedZone />
            <OrganizationScope />
            <AnalyticsIdentity />
            <StoreHydration />
            <FullOrganization />
            {hosted && <HostedAgents />}
            {pushKeys && <PushRefresh keys={pushKeys} userId={user.id} />}
            {frame(organizationId ? children : <ResumeOrganization />)}
          </OrganizationAddress>
        </ShownOrganizationProvider>
      </Prefetched>
    </FullMessages>
  );
}
