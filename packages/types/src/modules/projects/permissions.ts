import type { OrganizationRole } from "../auth/enums";

export const PROJECTS_PERMISSIONS = {
  /** PRJ-02, PRJ-06: a viewer, a commenter or a guest makes no project, nor deletes one. */
  createProject: ["owner", "admin", "editor"],
} as const satisfies Record<string, readonly OrganizationRole[]>;
