import { ShieldCheck } from "lucide-react";
import type { NavEntry } from "@/components/nav-entry";

/** Data and an icon only: the sidebar is on every page, so it must not carry a screen. */
export const USERS_NAV = [
  { href: "/admin/users", label: "users.nav", icon: ShieldCheck },
] as const satisfies readonly NavEntry[];
