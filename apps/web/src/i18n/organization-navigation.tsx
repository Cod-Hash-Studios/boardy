"use client";

import { ORGANIZATION_PARAM } from "@app/types";
import { createNavigation } from "next-intl/navigation";
import { type ComponentProps, createContext, use, useMemo } from "react";
import { carriesOrganization } from "@/lib/organization-address";
import { routing } from "./routing";

const navigation = createNavigation(routing);

type Router = ReturnType<typeof navigation.useRouter>;
type Link = typeof navigation.Link;
type Href = Parameters<Router["push"]>[0];

/** The organization the pages' addresses name, given by `OrganizationAddress`: none for a person of one alone. */
export const AddressOrganization = createContext<string | null>(null);

/** The address with the organization to name, on the pages that carry it, unless it names one. */
function carrying<H extends Href | ComponentProps<Link>["href"]>(
  href: H,
  organizationId: string | null,
): H | Href {
  const { pathname, query, ...rest } =
    typeof href === "string" ? { pathname: href, query: undefined } : { query: undefined, ...href };
  if (!organizationId || !carriesOrganization(pathname)) return href;
  const given = typeof query === "string" ? Object.fromEntries(new URLSearchParams(query)) : query;
  if (given && ORGANIZATION_PARAM in given) return href;
  return { ...rest, pathname, query: { ...given, [ORGANIZATION_PARAM]: organizationId } } as Href;
}

/**
 * The landing is a document of its own (decision 0029), which the router reads nothing of: asked
 * ahead, it came whole for nothing, and its request never ended, its answer kept by no cache.
 */
const ahead = (href: ComponentProps<Link>["href"]) => (href === "/" ? { prefetch: false } : {});

function AppLink({ href, ...props }: ComponentProps<Link>) {
  const organizationId = use(AddressOrganization);
  return <navigation.Link href={carrying(href, organizationId)} {...ahead(href)} {...props} />;
}

/** next-intl's, which also keeps the tab in its organization: a link opened in a new tab shows the same one. */
export const Link = AppLink as typeof navigation.Link;

export function useRouter(): Router {
  const router = navigation.useRouter();
  const organizationId = use(AddressOrganization);
  return useMemo(
    () => ({
      ...router,
      push: (href, options) => router.push(carrying(href, organizationId), options),
      replace: (href, options) => router.replace(carrying(href, organizationId), options),
      prefetch: (href, options) => router.prefetch(carrying(href, organizationId), options),
    }),
    [router, organizationId],
  );
}
