"use client";

import { useOrganizationId } from "@app/data/modules/users/hooks";
import { ChevronsUpDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { QueryState } from "@/components/query-state";
import { useShowOrganization } from "@/components/shown-organization";
import { RowsSkeleton } from "@/components/skeletons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useLeaveGuard } from "@/components/unsaved-changes";
import { useOutcome } from "@/hooks/use-outcome";
import { loadable } from "@/lib/loadable";
import { useOrganizations, useSetActiveOrganization } from "../hooks";
import { OrganizationMark } from "./organization-mark";

/** Loaded as it first opens: the switcher is on every page, the dialog's form on none of them. */
const CreateOrganizationDialog = loadable(() =>
  import("./create-organization").then((m) => m.CreateOrganizationDialog),
);

/**
 * The sidebar's header, like shadcn's `TeamSwitcher`: the organization one works in, its mark and
 * its name, its mark alone and centred on the folded rail. Its menu lists every organization to
 * switch to, the one shown checked, and ends on « create an organization », whose dialog opens
 * once the menu has closed. A switch moves this tab alone: to the same page of the other one, or to
 * its home from a project's. Its settings are at the sidebar's foot.
 */
export function OrgSwitcher() {
  const t = useTranslations("organizations.switcher");
  const say = useOutcome();
  const show = useShowOrganization();
  const organizationId = useOrganizationId();
  const query = useOrganizations();
  const setActive = useSetActiveOrganization();
  const leave = useLeaveGuard();
  const [creating, setCreating] = useState(false);
  const [asked, setAsked] = useState(false);

  return (
    <QueryState
      query={query}
      skeleton={<RowsSkeleton rows={1} className="px-2 py-1" />}
      error={t("loadError")}
    >
      {(organizations) => {
        if (organizations.length === 0) return null;
        const active = organizations.find((org) => org.id === organizationId);
        return (
          <SidebarMenu>
            <SidebarMenuItem>
              <DropdownMenu>
                {/* Named by its content, not an `aria-label`, which would replace
                    the organization's name a sighted person reads (WCAG 2.5.3):
                    the name first, then what the control is, for a screen reader. */}
                <DropdownMenuTrigger
                  render={
                    <SidebarMenuButton className="px-2 data-popup-open:bg-sidebar-accent group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!" />
                  }
                >
                  <OrganizationMark name={active?.name ?? ""} logo={active?.logo} active />
                  <span className="min-w-0 flex-1 truncate text-left type-body-strong group-data-[collapsible=icon]:hidden">
                    {active?.name ?? t("none")}
                  </span>
                  <span className="sr-only">, {t("label")}</span>
                  <ChevronsUpDown className="ml-auto group-data-[collapsible=icon]:hidden" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-(--anchor-width) min-w-64">
                  {/* Base UI throws on a group label outside its group, as the menu opens. */}
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t("heading")}</DropdownMenuLabel>
                    {/* An exclusive choice, so `menuitemradio`: the menu emits `aria-checked`
                        and renders the indicator for the active organization. */}
                    <DropdownMenuRadioGroup
                      value={active?.id ?? ""}
                      // A form's unsaved changes ask first, as before leaving a page.
                      onValueChange={(id) => {
                        if (id === active?.id) return;
                        leave(async () => {
                          if (await say(setActive.mutateAsync(id))) show(id);
                        });
                      }}
                    >
                      {organizations.map((org) => (
                        <DropdownMenuRadioItem
                          key={org.id}
                          value={org.id}
                          disabled={setActive.isPending}
                          className="gap-3"
                        >
                          <OrganizationMark
                            name={org.name}
                            logo={org.logo}
                            active={org.id === active?.id}
                          />
                          <span className="truncate">{org.name}</span>
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                  <DropdownMenuItem
                    className="mt-1 gap-3"
                    onSelect={() => {
                      setAsked(true);
                      setCreating(true);
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-7 shrink-0 items-center justify-center rounded-item bg-muted"
                    >
                      <Plus className="size-(--size-icon-sm)" />
                    </span>
                    {t("create")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {asked ? (
                <CreateOrganizationDialog open={creating} onOpenChange={setCreating} />
              ) : null}
            </SidebarMenuItem>
          </SidebarMenu>
        );
      }}
    </QueryState>
  );
}
