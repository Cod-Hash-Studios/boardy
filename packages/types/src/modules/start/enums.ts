/** Where a start stands (STA-14): the step its page opens at, in the order they come. */
export const START_STEPS = ["references", "app", "agent"] as const;
export type StartStep = (typeof START_STEPS)[number];
