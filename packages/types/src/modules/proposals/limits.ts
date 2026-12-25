/** What a proposal holds, and how many stand behind one screen or section (`docs/decisions/0035`). */
export const PROPOSAL_LIMITS = {
  /** Every one behind a screen or a section, discarded included: a letter each, A to Z. */
  perTarget: 26,
  /** The proposals one read of a board answers, the newest first. */
  listed: 500,
  /** Its elements, its words and its mood, written as JSON; a whole file apart, bounded as a screen's. */
  differenceBytes: 200_000,
  /** The screens of a section one changes. */
  screens: 40,
  /** The elements replaced, and the words and images changed, each. */
  changes: 100,
  /** The variables of its mood. */
  variables: 60,
  variableName: 60,
  variableValue: 200,
  /** What finds an element: a selector, or its id. */
  element: 200,
  /** The words of one element. */
  text: 2_000,
  src: 1_000,
  name: 60,
  note: 280,
  reason: 500,
  /** The links to clients open at once on a board, the places of one, and its client's name. */
  links: 30,
  linkPlaces: 20,
  linkName: 60,
  /** What a client says of the one they prefer, and how long the version it is of may read. */
  opinion: 500,
  version: 60,
} as const;

/** The days a client's link may open for (PRP-19). */
export const LINK_DAYS = [7, 30, 90] as const;
