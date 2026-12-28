"use client";

import { useMe } from "@app/data/modules/users/hooks";
import { may } from "@app/utils/permissions";
import { isPlatformAdmin } from "@app/utils/roles";
import { ArrowLeft, Clock, House, Images, Settings, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { AheadLink } from "@/components/ahead-link";
import { Logo } from "@/components/logo";
import { TRANSITION } from "@/components/route-transition";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { NotificationBell } from "@/modules/notifications/components/notification-bell";
import { OrgSwitcher } from "@/modules/organizations/components/org-switcher";
import { useMyRole } from "@/modules/organizations/hooks";
import { ProjectsNav } from "@/modules/projects/components/projects-nav";
import { ADMIN_NAV, NAV } from "./nav";
import { UserMenu } from "./user-menu";

/** A control drawn on the dark sidebar: round, and lit by the sidebar's own hover. */
const ON_SIDEBAR =
  "size-(--size-target) rounded-control text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-expanded:bg-sidebar-accent";

/** What stands over the folders, on every page. */
const PLACES = [
  { href: "/dashboard", label: "common.nav.dashboard", icon: House },
  { href: "/library", label: "common.nav.library", icon: Images },
  { href: "/recents", label: "common.nav.recents", icon: Clock },
] as const;

// `"true"` marks the section the page is in, such as a record under its list.
function currentness(pathname: string, href: string): "page" | "true" | undefined {
  if (pathname === href) return "page";
  return pathname.startsWith(`${href}/`) ? "true" : undefined;
}

/**
 * The sidebar's head: the product's name in its middle and the control that folds the
 * sidebar; the language is in the person's menu, the notifications at the
 * foot. Folded to its rail, the two stack in one column. On a phone the
 * sheet shows the mark alone: the page's header holds the controls.
 */
function SidebarBrand() {
  const { state, isMobile } = useSidebar();
  const mark = "text-sidebar-accent-foreground";
  if (isMobile) return <Logo className={cn("h-(--size-header) px-3", mark)} />;
  if (state === "expanded")
    return (
      <div className="relative flex h-(--size-header) items-center justify-center">
        {/* Its letters on the control's middle, whatever its y reaches under them. */}
        <Logo className={cn("translate-y-0.5", mark)} />
        <SidebarTrigger className={cn("absolute end-0", ON_SIDEBAR)} />
      </div>
    );
  return (
    <div className="flex flex-col items-center gap-1">
      <Logo name={false} className={cn("h-(--size-header) justify-center", mark)} />
      <SidebarTrigger className={ON_SIDEBAR} hintSide="right" />
    </div>
  );
}

/**
 * The destinations in their groups, each under a small muted title, the
 * current one on a soft fill. The mark, the icons and the avatar share one
 * column, so every label lines up; folded, each icon names itself in a
 * tooltip. On a phone the sidebar is a sheet that closes once a link is followed.
 */
export function AppSidebar() {
  const t = useTranslations();
  const pathname = usePathname();
  const { data: user } = useMe();
  const role = useMyRole();
  const { setOpenMobile, state, isMobile } = useSidebar();
  // Folded, each icon names itself in a tooltip, whose module loads then alone.
  const folded = state === "collapsed" && !isMobile;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page closes the phone's sheet.
  useEffect(() => setOpenMobile(false), [pathname]);

  // The administration is a sidebar of its own, the same one with its entries alone: a platform
  // admin enters it from the foot of the app's, and its first line leads back.
  const admin = isPlatformAdmin(user?.role);
  const inAdmin = admin && (pathname === "/admin" || pathname.startsWith("/admin/"));
  const groups = inAdmin ? [ADMIN_NAV] : NAV;

  return (
    <Sidebar variant="floating" collapsible="icon">
      <SidebarHeader className="gap-1">
        <SidebarBrand />
        <OrgSwitcher />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t("common.nav.label")} className="flex min-h-0 flex-1 flex-col gap-4">
          {inAdmin ? (
            <SidebarGroup>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    tooltip={folded ? t("common.nav.backToApp") : undefined}
                  >
                    <Link href="/dashboard" transitionTypes={[...TRANSITION.tab]}>
                      <ArrowLeft />
                      <span>{t("common.nav.backToApp")}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>
          ) : (
            <>
              <SidebarGroup>
                <SidebarMenu>
                  {PLACES.map(({ href, label, icon: Icon }) => {
                    const current = currentness(pathname, href);
                    return (
                      <SidebarMenuItem key={href}>
                        <SidebarMenuButton
                          asChild
                          isActive={current !== undefined}
                          tooltip={folded ? t(label) : undefined}
                        >
                          <AheadLink
                            soon
                            href={href}
                            aria-current={current}
                            transitionTypes={[...TRANSITION.tab]}
                          >
                            <Icon />
                            <span>{t(label)}</span>
                          </AheadLink>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroup>
              <ProjectsNav canCreate={may("createProject", role)} />
            </>
          )}
          {groups.map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{t(group.label)}</SidebarGroupLabel>
              <SidebarMenu>
                {group.entries.map(({ href, label, icon: Icon }) => {
                  const current = currentness(pathname, href);
                  return (
                    <SidebarMenuItem key={href}>
                      <SidebarMenuButton
                        asChild
                        isActive={current !== undefined}
                        tooltip={folded ? t(label) : undefined}
                      >
                        <Link
                          href={href}
                          aria-current={current}
                          transitionTypes={[...TRANSITION.tab]}
                        >
                          <Icon />
                          <span>{t(label)}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
      <SidebarFooter className="pb-2">
        {admin && !inAdmin ? (
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild tooltip={folded ? t("common.nav.admin") : undefined}>
                <Link href="/admin" transitionTypes={[...TRANSITION.tab]}>
                  <ShieldCheck />
                  <span>{t("common.nav.admin")}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        ) : null}
        {/* The settings, the organization's first: at the foot, above the person, where one looks for them. */}
        {inAdmin ? null : (
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                isActive={currentness(pathname, "/settings") !== undefined}
                tooltip={folded ? t("common.nav.settings") : undefined}
              >
                <Link href="/settings/organization">
                  <Settings />
                  <span>{t("common.nav.settings")}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
        {/* The person and their notifications: side by side, stacked on the folded rail. */}
        <div className={cn("flex items-center gap-1", folded && "flex-col-reverse")}>
          <div className={cn("min-w-0", !folded && "flex-1")}>
            <UserMenu />
          </div>
          {isMobile ? null : <NotificationBell side="right" className={ON_SIDEBAR} />}
        </div>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
