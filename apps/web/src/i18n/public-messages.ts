import type { Domain } from "./domains";

type Messages = Record<string, unknown>;

/**
 * The domains sent on every page, including public ones. A public page's client component
 * that reads another domain renders raw keys in production.
 */
export const PUBLIC_DOMAINS = ["common"] as const satisfies readonly Domain[];

export function publicMessages(messages: Messages): Messages {
  return Object.fromEntries(PUBLIC_DOMAINS.map((domain) => [domain, messages[domain]]));
}
