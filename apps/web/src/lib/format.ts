/**
 * Pure display helpers derived from DTOs.
 * Dates and numbers go through `useFormatter()` instead, so server and client share locale and time zone.
 */

/** Must match the `--color-avatar-N` tokens in `globals.css`. */
const AVATAR_COLOR_COUNT = 8;

/** The same seed always gives the same avatar token. Used behind an `<AvatarFallback>`. */
export function hashColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return `var(--color-avatar-${(Math.abs(hash) % AVATAR_COLOR_COUNT) + 1})`;
}

/** "Anna Dupont" gives "AD", a single word its first two letters, an empty name "?". */
export function getInitials(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "?";
  const parts = trimmed.split(/\s+/).filter(Boolean);
  // The `?? ""` defaults only satisfy `noUncheckedIndexedAccess`: `parts` is never empty here.
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  return ((first[0] ?? "") + (last[0] ?? "")).toUpperCase();
}
