/** A project's lengths, read by the API and the dialog alike. */
export const PROJECT_LIMITS = {
  name: 100,
  nameMin: 2,
  /**
   * A logo's image, in bytes: a square of 128px, which the dialog draws it down to, weighs a tenth
   * of it. It is kept in the project's row and sent with it, so it stays small.
   */
  logoImageBytes: 48 * 1024,
  /** A site's address typed for its icon: a DNS name's bound, and room for a scheme and a path. */
  site: 300,
  /** `rules.md`, a project's design rules, in bytes: read whole in every agent's brief, so short. */
  rulesBytes: 4096,
  /** Live projects an organization holds: a bound on the lists every page reads, not a quota. */
  perOrganization: 500,
} as const;
