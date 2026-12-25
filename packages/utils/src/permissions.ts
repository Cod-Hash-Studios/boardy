import { ORGANIZATION_PERMISSIONS, type OrganizationAct } from "@app/types";
import { hasRole } from "./roles";

/** The API's guards and the web's controls both ask here, so a screen never offers what the API refuses. */
export function may(act: OrganizationAct, role: string | null | undefined): boolean {
  return hasRole(role, ...ORGANIZATION_PERMISSIONS[act]);
}
