"use client";

import { ShownOrganization } from "@app/data/hooks/shown-organization";
import { ORGANIZATION_PARAM } from "@app/types";
import { useRouter, useSearchParams } from "next/navigation";
import { createContext, type ReactNode, use, useCallback, useLayoutEffect, useState } from "react";
import { useAppLocale } from "@/hooks/use-app-locale";
import { getPathname, useRouter as useOrganizationRouter, usePathname } from "@/i18n/navigation";
import { carriesOrganization, organizationNamed } from "@/lib/organization-address";

const ShowOrganization = createContext<(organizationId: string | null) => void>(() => {});

/**
 * Gives the page and its shell the organization this tab shows (decision 0039): the one its address
 * names, else the one its project or its board is in (`InOrganization`), else the one the server
 * resolved. Another tab's switch changes none of the three.
 */
export function ShownOrganizationProvider({
  organizationId,
  children,
}: {
  /** As the server resolved it for the address it rendered (`getServerOrganization()`). */
  organizationId: string | null;
  children: ReactNode;
}) {
  const named = organizationNamed(usePathname(), useSearchParams());
  const [last, setLast] = useState({ served: organizationId, shown: organizationId });
  const shown = named ?? (organizationId === last.served ? last.shown : organizationId);
  if (shown !== last.shown || organizationId !== last.served)
    setLast({ served: organizationId, shown });
  const show = useCallback(
    (next: string | null) => setLast((held) => ({ ...held, shown: next })),
    [],
  );

  return (
    <ShowOrganization value={show}>
      <ShownOrganization value={shown}>{children}</ShownOrganization>
    </ShowOrganization>
  );
}

/**
 * A page about something of one organization: the tab shows it before the page is drawn, reached by
 * a link, by Back or by Forward, so nothing of the page is ever read in the one before.
 */
export function InOrganization({ id, children }: { id: string; children: ReactNode }) {
  const show = use(ShowOrganization);
  const shown = use(ShownOrganization);
  useLayoutEffect(() => show(id), [show, id]);
  return shown === id ? children : null;
}

/**
 * Moves this tab alone to another organization of the person's: to the same page of it, or to its
 * home from a page about something of the one shown.
 */
export function useShowOrganization(): (organizationId: string) => void {
  const router = useOrganizationRouter();
  const pathname = usePathname();
  return (organizationId) => {
    const query = { [ORGANIZATION_PARAM]: organizationId };
    router.push(
      carriesOrganization(pathname) && !pathname.includes("[")
        ? ({ pathname, query } as Parameters<typeof router.push>[0])
        : { pathname: "/dashboard", query },
    );
  };
}

/**
 * Leaves an organization that is no longer the person's, left, deleted or closed to them, for the
 * home of the one their session holds. Nothing is shown of the first meanwhile.
 */
export function useLeaveShownOrganization(): () => void {
  const show = use(ShowOrganization);
  const router = useRouter();
  const locale = useAppLocale();
  return useCallback(() => {
    show(null);
    router.push(getPathname({ href: "/dashboard", locale }));
    router.refresh();
  }, [show, router, locale]);
}
