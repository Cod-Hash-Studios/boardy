import { Megaphone } from "lucide-react";
import type { NavEntry } from "@/components/nav-entry";

/** Data and an icon only: the sidebar is on every page, so it must not carry a screen. */
export const BROADCASTS_NAV = [
  { href: "/admin/notifications", label: "broadcasts.nav", icon: Megaphone },
] as const satisfies readonly NavEntry[];
