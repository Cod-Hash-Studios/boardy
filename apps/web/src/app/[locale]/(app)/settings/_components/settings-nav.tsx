"use client";

import type { OrganizationAct } from "@app/types";
import { may } from "@app/utils/permissions";
import {
  Archive,
  Bell,
  Bot,
  Building2,
  ChevronDown,
  History,
  type LucideIcon,
  SlidersHorizontal,
  UserRound,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Link, usePathname } from "@/i18n/navigation";
import type { AppPathname } from "@/i18n/routing";
import { cn } from "@/lib/utils";
import { useMyRole } from "@/modules/organizations/hooks";

type Section =
  | "profile"
  | "preferences"
  | "notifications"
  | "organization"
  | "members"
  | "agents"
  | "activity"
  | "archives";

interface Entry {
  section: Section;
  href: `/settings/${string}` & AppPathname;
  icon: LucideIcon;
  /** Shown to the roles that may do this alone; its page says so to anyone else. */
  act?: OrganizationAct;
}

/** The settings' two groups: the person's account, then the active organization. */
export const SETTINGS_GROUPS: readonly { group: "account" | "organization"; entries: Entry[] }[] = [
  {
    group: "account",
    entries: [
      { section: "profile", href: "/settings/profile", icon: UserRound },
      { section: "preferences", href: "/settings/preferences", icon: SlidersHorizontal },
      { section: "notifications", href: "/settings/notifications", icon: Bell },
    ],
  },
  {
    group: "organization",
    entries: [
      { section: "organization", href: "/settings/organization", icon: Building2 },
      { section: "members", href: "/settings/members", icon: Users },
      { section: "agents", href: "/settings/agents", icon: Bot },
      { section: "activity", href: "/settings/activity", icon: History, act: "readAuditLog" },
      { section: "archives", href: "/settings/archives", icon: Archive, act: "readArchives" },
    ],
  },
];

function useGroups() {
  const role = useMyRole();
  const pathname = usePathname();
  const groups = SETTINGS_GROUPS.map(({ group, entries }) => ({
    group,
    entries: entries.filter((entry) => !entry.act || may(entry.act, role)),
  }));
  const current = groups.flatMap((group) => group.entries).find(({ href }) => href === pathname);
  return { groups, current };
}

const ENTRY =
  "flex h-(--size-input) items-center gap-3 rounded-item px-2 type-body-strong text-muted-foreground outline-hidden transition-colors hover:bg-secondary hover:text-foreground focus-visible:focus-ring focus-visible:ring-ring aria-[current=page]:bg-background aria-[current=page]:text-foreground [&_svg]:size-4 [&_svg]:shrink-0";

/**
 * The settings' navigation on a computer: its two groups, each under a small
 * title, the section shown on a soft fill. A section replaces the last in the
 * history, so Back leaves the settings at once.
 */
export function SettingsNav() {
  const t = useTranslations("common.settings");
  const { groups } = useGroups();
  const pathname = usePathname();
  return (
    <nav aria-label={t("label")} className="flex flex-col gap-3">
      {groups.map(({ group, entries }) => (
        <div key={group} className="flex flex-col gap-1">
          <p className="flex h-7 items-end px-2 pb-1 type-caption font-medium text-muted-foreground">
            {t(`groups.${group}`)}
          </p>
          <ul className="flex flex-col gap-1">
            {entries.map(({ section, href, icon: Icon }) => (
              <li key={section}>
                <Link
                  href={href}
                  replace
                  aria-current={pathname === href ? "page" : undefined}
                  className={ENTRY}
                >
                  <Icon aria-hidden />
                  <span className="min-w-0 flex-1">{t(`sections.${section}`)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** The same navigation on a phone: a menu on the section shown, its groups under their titles. */
export function SettingsNavMenu({ className }: { className?: string }) {
  const t = useTranslations("common.settings");
  const { groups, current } = useGroups();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" className={cn("min-w-0 type-body-strong", className)} />}
      >
        <span className="min-w-0">{current ? t(`sections.${current.section}`) : t("title")}</span>
        <ChevronDown aria-hidden />
        <span className="sr-only">, {t("label")}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-64">
        {groups.map(({ group, entries }) => (
          <DropdownMenuGroup key={group}>
            <DropdownMenuLabel>{t(`groups.${group}`)}</DropdownMenuLabel>
            {entries.map(({ section, href, icon: Icon }) => (
              <DropdownMenuItem key={section} render={<Link href={href} replace />}>
                <Icon aria-hidden />
                {t(`sections.${section}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
