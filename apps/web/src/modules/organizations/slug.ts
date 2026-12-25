import { organizationSlug } from "@app/utils/slug";

/**
 * A random suffix keeps two "Acme" organizations from colliding. The native app shares `organizationSlug()`.
 * The suffix comes from `crypto.randomUUID()`, always eight digits, which `Math.random()` does not guarantee.
 */
export function slugify(input: string, { suffix = true }: { suffix?: boolean } = {}): string {
  return organizationSlug(input, suffix ? crypto.randomUUID() : null);
}
