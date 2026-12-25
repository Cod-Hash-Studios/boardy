/** What a page holds besides its screens: a zone, a section in it (down to four levels), an object. */
export const NODE_KINDS = ["zone", "section", "object"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

/**
 * Why a batch passed a change over, never refusing it (BRD-10): what it names was archived or removed
 * since, a section would sit past the fourth level or hold what holds it, its parent sits on another
 * page, its id is taken, the page holds `BOARD_LIMITS.nodesPerPage` nodes, an image placed or a zone
 * restored would pass the organization's bounds, or what holds it waits archived (`held`), or another
 * changed what it writes since the sender's base (`changed`).
 */
export const SKIP_REASONS = [
  "gone",
  "too_deep",
  "cycle",
  "other_page",
  "exists",
  "page_full",
  "bounds",
  "held",
  "changed",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/**
 * What a change writes, each stamped with the page revision of the batch that last wrote it by hand:
 * a thing's place (`x`, `y`, `w`, `h`, its parent) and, a node's alone, its look (its name, an
 * object's drawing). A skip `changed` names the one another wrote.
 */
export const FACET_KINDS = ["place", "look"] as const;
export type Facet = (typeof FACET_KINDS)[number];

/**
 * What a screen's drawing found it cannot show whole, shown beside its name on the board
 * (`screens`' `ScreenWarningDTO`, these kinds): a block sized by the viewport, a block scrolling
 * inside, a page past the drawing's height.
 */
export const DRAWN_WARNINGS = ["viewport_bound", "scrolls_inside", "past_height"] as const;
/**
 * What it found that does not hold in the page as it is laid out (BRD-66), shown there too: a page
 * wider than its frame, texts cut by their box or out of it, texts over one another, targets under
 * 24 pixels with another against them (WCAG 2.5.8).
 */
export const DRAWN_FAULTS = ["too_wide", "text_unfit", "texts_overlap", "small_target"] as const;
export type DrawnFault = (typeof DRAWN_FAULTS)[number];
/** What the mark beside a screen's name says. */
export type DrawnWarning = (typeof DRAWN_WARNINGS)[number] | DrawnFault;

/** What a published prototype is shown in (BRD-70): the reader's own window, a phone, a computer. */
export const PUBLICATION_DEVICES = ["auto", "phone", "desktop"] as const;
export type PublicationDevice = (typeof PUBLICATION_DEVICES)[number];
