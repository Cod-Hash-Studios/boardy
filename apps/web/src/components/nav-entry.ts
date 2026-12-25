import type { LucideIcon } from "lucide-react";
import type { ModuleDomain } from "@/i18n/domains";
import type { AppMessages } from "@/i18n/messages";
import type { AppPathname } from "@/i18n/routing";

type NavHref = Exclude<AppPathname, `${string}[${string}`>;

/** A full message key: `common.nav.*` for the platform, `<module>.nav` for a module. */
type NavLabel =
  | `common.nav.${Exclude<keyof AppMessages["common"]["nav"], "label" | "account" | "admin" | "groups" | "settings">}`
  | {
      [M in ModuleDomain]: AppMessages[M] extends { nav: string } ? `${M}.nav` : never;
    }[ModuleDomain];

/**
 * A module declares its entry in `modules/<m>/nav.ts` as data, never a screen component,
 * since the sidebar is a client component on every page.
 */
export interface NavEntry {
  href: NavHref;
  label: NavLabel;
  icon: LucideIcon;
}

/** A group of the sidebar's destinations, under its small title. */
export interface NavGroup {
  label: `common.nav.groups.${keyof AppMessages["common"]["nav"]["groups"]}`;
  entries: readonly NavEntry[];
}
