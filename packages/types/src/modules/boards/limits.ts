/** A board's lengths and bounds, read by the API and the editor alike. */
export const BOARD_LIMITS = {
  name: 100,
  nameMin: 2,
  pageName: 60,
  nodeName: 100,
  /** A zone is 0, its sections 1 to 4 (BRD-03). */
  maxDepth: 4,
  /** The changes one batch carries: a gesture's, sent within 2 seconds (BRD-10). */
  changesPerBatch: 1000,
  /** A note's text. */
  noteText: 5000,
  /** The runs of a text written another way than the rest (bold, a link…). */
  marks: 500,
  /** The address a run of a text leads to. */
  link: 2000,
  /**
   * The points of a line drawn freehand: a longer one is thinned to fit (BRD-43). At a tenth of a
   * unit each, a line of that many stays well under a request's ceiling, which a batch must fit.
   */
  drawPoints: 1000,
  /** Live boards a project holds: a bound on the list its home reads, not a quota. */
  perProject: 200,
  /** The boards one search of the organization answers (BRD-45). */
  found: 50,
  /** The boards the organization's home lists, the last changed first (BRD-49). */
  recent: 24,
  /** The zones, sections and objects a page holds, archived ones included (the beta). */
  nodesPerPage: 5000,
  /** The screens a board's card shows (PRJ-08). */
  covers: 3,
  /** The nodes a card's preview draws of its first page (PRJ-08). */
  previewNodes: 200,
  /** Live pages a board holds. */
  pagesPerBoard: 50,
  /** The prototypes a board has published at once (BRD-70). */
  publications: 50,
  /** A public link's token as an address may carry one: ours are 32 characters (BRD-41). */
  publicTokenMin: 16,
  publicTokenMax: 128,
} as const;
