/**
 * The accounts Claude Code signs in with by itself, each a flag of `claude auth login`: a plan, the
 * Console's usage billing, a company's sign-in. All of them are offered: none may be shut
 * (https://code.claude.com/docs/en/legal-and-compliance).
 */
export const HOSTED_WAYS = ["plan", "console", "sso"] as const;
export type HostedWay = (typeof HOSTED_WAYS)[number];
