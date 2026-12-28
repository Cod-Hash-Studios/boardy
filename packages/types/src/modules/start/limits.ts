/** A start's lengths, read by the API and the pages alike. */
export const START_LIMITS = {
  /** What the person says they want, under what an agent is sent at once (`LOCAL_RUN_LIMITS`). */
  words: 4000,
  wordsMin: 2,
  /** Pictures and links together: past that, a reference says nothing more. */
  references: 8,
  /** What is kept of one picture (STA-05). */
  keep: 4,
  /** A picture's or a choice's name in our library, and a dropped file's own. */
  libraryId: 40,
  fileName: 200,
  link: 2000,
} as const;
