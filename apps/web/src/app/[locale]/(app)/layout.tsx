import { projectsQuery } from "@app/data/modules/projects/queries";
import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { PageBanner } from "@/components/page-banner";
import { RouteTransition } from "@/components/route-transition";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { routing } from "@/i18n/routing";
import { prefetchInOrganization } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { screensOrigin } from "@/lib/push/config";
import { AppHeader } from "./_components/app-header";
import { AppSidebar } from "./_components/app-sidebar";
import { SignedIn } from "./_components/signed-in";
import { WelcomeGate } from "./_components/welcome-gate";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The signed-in app in its shell: the sidebar, the header, the page (`SignedIn` guards it). */
export default async function AppLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: "common" });
  const [screens, projects] = await Promise.all([
    screensOrigin(),
    // The sidebar's list, there with the page it stands beside.
    prefetchInOrganization((queryClient, options, organizationId) =>
      queryClient.prefetchQuery(projectsQuery(organizationId, options)),
    ),
  ]);
  return (
    <SignedIn
      params={params}
      frame={(page) => (
        <SidebarProvider>
          {/* The boards' previews and screens come from the screens' own origin: its connection
            opens while the page boots, not once a list names a picture (about a second on a
            distant link). React hoists the link into the head. */}
          {screens ? <link rel="preconnect" href={screens} /> : null}
          {/* Skip link (WCAG 2.4.1), first in the tab order. */}
          <a
            href="#main"
            className="sr-only rounded-control bg-background px-4 py-2 type-body-strong focus-ring ring-ring focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
          >
            {t("skipToContent")}
          </a>
          <Prefetched state={projects}>
            <AppSidebar />
          </Prefetched>
          <SidebarInset>
            <AppHeader />
            {/* Without `tabIndex={-1}`, Chromium leaves focus on `<body>` after the
              skip link and a screen reader announces nothing. */}
            <div className="flex-1 outline-none" id="main" tabIndex={-1}>
              <PageBanner className="top-(--size-header)" />
              {/* Each screen's `Page` sets its gutter and its width, its
                header flush with the panel (`components/page.tsx`). */}
              <RouteTransition>{page}</RouteTransition>
            </div>
          </SidebarInset>
          {/* ONB-09: a person's first arrival, over the shell. */}
          <WelcomeGate />
        </SidebarProvider>
      )}
    >
      {children}
    </SignedIn>
  );
}
