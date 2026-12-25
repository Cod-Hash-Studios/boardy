/** Which unread notifications to announce: plain values, the asking is `notifications.ts`'s. */

/** More at once would bury the desktop: the badge counts the rest. */
const SHOWN_AT_ONCE = 3;

export class News {
  /** When the newest seen was written; `null` until a first look, whose unread ones are old news. */
  #newest: string | null = null;

  /** What to announce of the unread, the newest first; `null` forgets, as a sign-out does. */
  look<T extends { readonly createdAt: string }>(unread: readonly T[] | null): readonly T[] {
    const newest = this.#newest;
    if (!unread) {
      this.#newest = null;
      return [];
    }
    const written = unread.map(({ createdAt }) => createdAt);
    this.#newest = [newest ?? "", ...written].sort().at(-1) ?? null;
    if (newest === null) return [];
    // By its date: an old one enters the page asked for once newer ones are read.
    return unread.filter(({ createdAt }) => createdAt > newest).slice(0, SHOWN_AT_ONCE);
  }
}
