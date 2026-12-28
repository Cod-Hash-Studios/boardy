import { UNSHOWN } from "./ids";
import { type Tag, tagsOf } from "./markup";

/** How many characters two texts begin alike with, or end with, `most` at the most. */
function alike(one: string, other: string, most: number, fromEnd: boolean): number {
  let count = 0;
  while (count < most) {
    const [a, b] = fromEnd ? [one.length - 1 - count, other.length - 1 - count] : [count, count];
    if (one.charCodeAt(a) !== other.charCodeAt(b)) break;
    count++;
  }
  return count;
}

/**
 * The element of a file that holds all a write changed of it, by its place as `data-cb-at` counts
 * them, the smallest one; `null` where that is the page itself, or what it reads rather than shows:
 * its style, its scripts.
 */
export function changedElement(before: string, after: string): number | null {
  if (before === after) return null;
  const most = Math.min(before.length, after.length);
  const from = alike(before, after, most, false);
  const to = after.length - alike(before, after, most - from, true);
  let found: { at: number; tag: Tag } | null = null;
  for (const [at, tag] of tagsOf(after).entries()) {
    if (tag.at > from) break;
    // One left unclosed says nothing of where it ends: what holds it does.
    if ((tag.closing?.end ?? tag.end) >= to) found = { at, tag };
  }
  return found && !UNSHOWN.has(found.tag.name) ? found.at : null;
}
