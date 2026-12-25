/** Where a proposal stands: decided by a person, or open until one does. */
export const PROPOSAL_STATES = ["open", "kept", "discarded"] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

/** What a mix takes from a proposal: one of its layers whole, or one element it replaces. */
export const MIX_LAYERS = ["mood", "layout", "content", "block"] as const;
export type MixLayer = (typeof MIX_LAYERS)[number];
