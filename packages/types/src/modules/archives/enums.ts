/** What waits in the archives: never an object, which comes back through the history (Deletion). */
export const ARCHIVED_KINDS = ["project", "board", "page", "zone", "section", "screen"] as const;
export type ArchivedKind = (typeof ARCHIVED_KINDS)[number];

/** How long a deletion waits before it leaves the archives. */
export const ARCHIVE_DAYS = 30;
