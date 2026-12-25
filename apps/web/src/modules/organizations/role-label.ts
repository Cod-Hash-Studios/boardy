"use client";

import { organizationRoleOf, primaryRole } from "@app/utils/roles";
import { useTranslations } from "next-intl";

/** The highest managed role, translated. A role the product does not manage shows as stored. */
export function useRoleLabel(): (role: string | null | undefined) => string {
  const tRoles = useTranslations("organizations.roles");
  return (role) => {
    const known = organizationRoleOf(role);
    return known === "unknown" ? primaryRole(role) : tRoles(known);
  };
}
