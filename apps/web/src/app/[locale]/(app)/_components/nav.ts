import type { NavGroup } from "@/components/nav-entry";
import { BROADCASTS_NAV } from "@/modules/broadcasts/nav";
import { STATS_NAV } from "@/modules/stats/nav";
import { USERS_NAV } from "@/modules/users/nav";

/**
 * The sidebar's groups beside the projects, each a module's lines from its `modules/<m>/nav.ts`. No
 * test notices a missing entry, as the end-to-end suite types URLs. Arrays, per decision 0025's
 * exception for ordered lists. None in Boardy: its projects are the navigation (`HOME · Project ·
 * Main`), the organization is reached by its switcher, the person's settings by their menu.
 */
export const NAV: readonly NavGroup[] = [];

/** Shown to platform admins only. */
export const ADMIN_NAV: NavGroup = {
  label: "common.nav.groups.admin",
  entries: [...USERS_NAV, ...STATS_NAV, ...BROADCASTS_NAV],
};
