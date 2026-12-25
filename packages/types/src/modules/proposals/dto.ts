import { z } from "zod";
import { shownOnce } from "../../route-entries";
import { elementNameSchema } from "../screens/dto";
import { MIX_LAYERS, PROPOSAL_STATES } from "./enums";

/** An element of a screen replaced: named by its id in the file (`docs/decisions/0033`). */
const layoutChangeSchema = z.object({ screenId: z.uuid(), id: z.string(), html: z.string() });
export type LayoutChange = z.infer<typeof layoutChangeSchema>;

/** The words or the image of an element. */
const contentChangeSchema = z.object({
  screenId: z.uuid(),
  id: z.string(),
  text: z.string().optional(),
  src: z.string().optional(),
});
export type ContentChange = z.infer<typeof contentChangeSchema>;

/** What a proposal changes, its whole files apart: kept as one value, and read as it is kept. */
export const proposalDifferenceSchema = z.object({
  mood: z.record(z.string(), z.string()),
  layout: layoutChangeSchema.array(),
  content: contentChangeSchema.array(),
});
export type ProposalDifference = z.infer<typeof proposalDifferenceSchema>;

/** Who wrote or decided: a person, and the agent that wrote or handed it on for them. */
const signedSchema = z.object({
  id: z.uuid().nullable(),
  /** `null` once their account is gone. */
  name: z.string().nullable(),
  agent: z.string().nullable(),
});

/** What a person made of a proposal, by hand or handed on by their agent. */
const decisionSchema = z.object({
  /** Why, in their words; empty when they gave none. */
  reason: z.string(),
  by: signedSchema,
  /** What they told the agent that handed it on, as it says so; `null` when they decided by hand. */
  said: z.string().nullable(),
  at: z.iso.datetime(),
});

/** What a proposal does to one screen. */
const proposalScreenSchema = z.object({
  id: z.uuid(),
  path: z.string(),
  title: z.string(),
  /** The screen's file as it is now. */
  sha256: z.string(),
  /** It brings a whole file, not a few elements. */
  whole: z.boolean(),
  /**
   * The screen was written since the proposal was: its elements are put on what it is now. Keeping
   * another proposal behind the same place is no such change.
   */
  changed: z.boolean(),
  /** While it is open, what it names and the screen no longer holds: it then shows on its own base. */
  lost: elementNameSchema.array(),
  /** Its page, at a signed, short-lived address. */
  url: z.string(),
});

/** What a mix took, and from which proposal as it was then: its letter may be another's since. */
export const mixedFromSchema = z.object({
  letter: z.string(),
  name: z.string(),
  layers: z.enum(MIX_LAYERS).array(),
});
export type MixedFrom = z.infer<typeof mixedFromSchema>;

/** What a client made of the place through their link (PRP-20): an opinion, never the decision. */
const opinionSchema = z.object({
  /** The client's name, as whoever made the link wrote it. */
  name: z.string(),
  words: z.string(),
  /** The proposal was written again since: they said it of what it was. */
  stale: z.boolean(),
  at: z.iso.datetime(),
});

/** A proposal behind a screen or a section (`docs/decisions/0035`). */
export const proposalSchema = z
  .object({
    id: z.uuid(),
    boardId: z.uuid(),
    /** The screen it stands behind, or the section. */
    screenId: z.uuid().nullable(),
    sectionId: z.uuid().nullable(),
    letter: z.string(),
    name: z.string(),
    note: z.string(),
    state: z.enum(PROPOSAL_STATES),
    author: signedSchema,
    /** `null` while it is open. */
    decision: decisionSchema.nullable(),
    /** Which of the three layers it changes. */
    layers: z.object({ mood: z.boolean(), layout: z.boolean(), content: z.boolean() }),
    screens: proposalScreenSchema.array(),
    /**
     * Kept, then written again: it is open, and its screens still hold what it was. Opening it
     * again gives them back what they were before.
     */
    inPlace: z.boolean(),
    /** The proposals it was mixed from, by letter; `null` for one written. */
    mixedFrom: mixedFromSchema.array().nullable(),
    /** The clients who prefer it; none is told to an agent. */
    opinions: opinionSchema.array(),
    createdAt: z.iso.datetime(),
    revision: z.int().positive(),
  })
  .meta({ id: "ProposalDTO" });
export type ProposalDTO = z.infer<typeof proposalSchema>;

/** One proposal with what it changes. */
export const proposalDetailSchema = proposalSchema
  .extend({ difference: proposalDifferenceSchema })
  .meta({ id: "ProposalDetailDTO" });
export type ProposalDetailDTO = z.infer<typeof proposalDetailSchema>;

/** A line of a board's decisions: which proposal, where, and why. */
export const proposalDecisionSchema = proposalSchema
  .pick({
    id: true,
    screenId: true,
    sectionId: true,
    letter: true,
    name: true,
    state: true,
    revision: true,
  })
  .extend({
    decision: decisionSchema,
    screens: proposalScreenSchema.pick({ id: true, path: true, title: true }).array(),
  })
  .meta({ id: "ProposalDecisionDTO" });
export type ProposalDecisionDTO = z.infer<typeof proposalDecisionSchema>;

/** Several proposals of one place mixed, shown and not yet written (PRP-18). */
export const mixSchema = z
  .object({
    screens: proposalScreenSchema
      .pick({ id: true, path: true, title: true, url: true })
      .extend({
        /** What was asked for and has no place in the mix: none of it is left out unsaid. */
        lost: elementNameSchema.array(),
      })
      .array(),
    /** The elements its place's open proposals replace: each may be taken alone. */
    blocks: elementNameSchema
      .extend({ proposalId: z.uuid(), screenId: z.uuid(), id: z.string() })
      .array(),
  })
  .meta({ id: "ProposalMixDTO" });
export type ProposalMixDTO = z.infer<typeof mixSchema>;

/** A client's link to some places of a board, while it opens (PRP-19). */
export const proposalLinkSchema = z
  .object({
    id: z.uuid(),
    /** The client it was made for, who signs what is said through it. */
    name: z.string(),
    /** The screens and the sections it shows the proposals of, by id. */
    places: z.uuid().array(),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: "ProposalLinkDTO" });
export type ProposalLinkDTO = z.infer<typeof proposalLinkSchema>;

export const createdProposalLinkSchema = proposalLinkSchema
  .extend({ token: shownOnce(z.string()) })
  .meta({ id: "CreatedProposalLinkDTO" });
export type CreatedProposalLinkDTO = z.infer<typeof createdProposalLinkSchema>;

/** What a client's link opens: the proposals of its places, and nothing else of the board. */
export const clientProposalsSchema = z
  .object({
    /** The client's own name. */
    name: z.string(),
    places: z
      .object({
        id: z.uuid(),
        title: z.string(),
        /** Those open, by letter; none once the place was decided of. */
        proposals: z
          .object({
            id: z.uuid(),
            name: z.string(),
            /** What it shows now, its screens' parts and sheet included: an opinion says what it is of. */
            version: z.string(),
            pages: z
              .object({
                id: z.uuid(),
                title: z.string(),
                w: z.number(),
                h: z.number(),
                url: z.string(),
              })
              .array(),
          })
          .array(),
        /** What they said here last, while the one they chose is still open. */
        opinion: z
          .object({ proposalId: z.uuid(), words: z.string(), stale: z.boolean() })
          .nullable(),
      })
      .array(),
  })
  .meta({ id: "ClientProposalsDTO" });
export type ClientProposalsDTO = z.infer<typeof clientProposalsSchema>;
