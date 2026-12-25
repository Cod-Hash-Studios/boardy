/** What a person may do on a project or a board, widest last (Access). */
export const SHARE_ACCESS = ["view", "comment", "edit"] as const;
export type Access = (typeof SHARE_ACCESS)[number];

/** What a share opens: one project, or one board of it. */
export const TARGET_KINDS = ["project", "board"] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

/** Where a person lands once signed in (AUTH-05, AUTH-09 to AUTH-11, AUTH-14). */
export const LANDING_KINDS = [
  "onboarding",
  "organization",
  "project",
  "board",
  "invitation",
  "nothing-open",
] as const;

/**
 * Which onboarding form an account sees, read from the account (ONB-01, ONB-03, ONB-06); `name` for one
 * that belongs somewhere already, or whose shared item went meanwhile (ONB-08).
 */
export const ONBOARDING_FORMS = ["maker", "share", "invitation", "name"] as const;
