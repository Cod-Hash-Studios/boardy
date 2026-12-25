import type { ErrorStatus } from "../../api";

export const PROJECTS_ERRORS = {
  /** A project this person may not reach answers as one that does not exist (0013). */
  PROJECT_NOT_FOUND: 404,
  /** A logo's image whose bytes are not the image it declares. */
  LOGO_IMAGE_REFUSED: 422,
  /** The organization holds `PROJECT_LIMITS.perOrganization` live projects already. */
  PROJECT_LIMIT_REACHED: 403,
  /** No icon read from the site typed: no public site's address, no answer, or no image small enough. */
  SITE_ICON_NOT_FOUND: 422,
} as const satisfies Record<string, ErrorStatus | null>;
