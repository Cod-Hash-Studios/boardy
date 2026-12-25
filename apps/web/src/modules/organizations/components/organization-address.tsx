"use client";

import { useOrganizationId } from "@app/data/modules/users/hooks";
import { ORGANIZATION_PARAM } from "@app/types";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useEffectEvent } from "react";
import { usePathname } from "@/i18n/navigation";
import { AddressOrganization } from "@/i18n/organization-navigation";
import { carriesOrganization, organizationNamed } from "@/lib/organization-address";
import { useOrganizations } from "../hooks";

/**
 * Keeps the organization the tab shows in its address and in the page's links, for a person of
 * several, so a reload or a link opened in a new tab shows the same one (decision 0039). Whoever has
 * one alone sees nothing of it: every address of theirs opens there.
 */
export function OrganizationAddress({ children }: { children: ReactNode }) {
  const shown = useOrganizationId();
  const { data: organizations } = useOrganizations();
  const pathname = usePathname();
  const named = organizationNamed(pathname, useSearchParams());
  const theirOnly = organizations?.length === 1 && organizations[0]?.id === shown;
  // The list unread, or emptied by a sign-out, decides nothing.
  const toName = organizations ? (theirOnly ? null : shown) : named;

  const keep = useEffectEvent((page: string, held: string | null, organization: string | null) => {
    if (!organization || held === toName || !carriesOrganization(page)) return;
    // Next follows the history from an effect of its own, after its children's: before it, the entry
    // would lose the state Back reads.
    queueMicrotask(() => {
      const address = new URL(window.location.href);
      if (toName) address.searchParams.set(ORGANIZATION_PARAM, toName);
      else address.searchParams.delete(ORGANIZATION_PARAM);
      window.history.replaceState(null, "", address);
    });
  });
  // As the page arrives, never as the list changes: an organization joined or left is followed by a
  // move, which Next drops when the history is written meanwhile.
  useEffect(() => keep(pathname, named, shown), [pathname, named, shown]);

  return <AddressOrganization value={toName}>{children}</AddressOrganization>;
}
