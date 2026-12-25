import { ChartColumn } from "lucide-react";
import type { NavEntry } from "@/components/nav-entry";

/** Data and an icon only: the sidebar is on every page, so it must not carry a screen. */
export const STATS_NAV = [
  { href: "/admin/stats", label: "stats.nav", icon: ChartColumn },
] as const satisfies readonly NavEntry[];
