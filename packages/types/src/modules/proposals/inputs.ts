import { z } from "zod";
import { booleanQuerySchema, sha256Schema } from "../../inputs";
import { isUuid } from "../../patterns";
import { IMAGE_SIZES } from "../screens/enums";
import { isWhole, screenPathSchema } from "../screens/inputs";
import { SCREEN_LIMITS } from "../screens/limits";
import { PROPOSAL_STATES } from "./enums";
import { LINK_DAYS, PROPOSAL_LIMITS } from "./limits";

/** Text as a person or an agent writes it: Postgres holds no NUL, in a text nor in JSON. */
const textSchema = (max: number) =>
  z
    .string()
    .max(max)
    .refine((text) => !text.includes("\u0000"), "A text holds no NUL character");

/** A custom property's value, written in a sheet as it is: nothing in it ends its declaration. */
const variableValueSchema = z
  .string()
  .trim()
  .min(1)
  .max(PROPOSAL_LIMITS.variableValue)
  .refine(
    (value) => /^[^;{}<>\\!\p{Cc}]*$/u.test(value) && !value.includes("/*") && isWhole(value),
    "A variable's value is like #fbfaf7 or 12px, and ends no declaration",
  );

/** A proposal's mood: `{ "--paper": "#fbfaf7" }`. */
export const moodSchema = z
  .record(
    z
      .string()
      .max(PROPOSAL_LIMITS.variableName)
      .regex(/^--[a-zA-Z][\w-]*$/, "A variable's name is like --paper"),
    variableValueSchema,
  )
  .refine(
    (mood) => Object.keys(mood).length <= PROPOSAL_LIMITS.variables,
    `${PROPOSAL_LIMITS.variables} variables at most`,
  );

/** One element of the screen: a selector that finds it alone (`h1`, `.hero > a`, `[data-cb-id="k3x9ab"]`). */
const elementSchema = textSchema(PROPOSAL_LIMITS.element).trim().min(1);

/** The screen's path; left out for a proposal behind one screen. */
const screen = screenPathSchema.optional();

const layoutSchema = z
  .object({
    screen,
    element: elementSchema.optional(),
    /** What stands in the element's place; empty takes it out. */
    html: textSchema(PROPOSAL_LIMITS.differenceBytes).optional(),
    /** The screen's whole file, where little of it is kept. */
    file: z.string().min(1).max(SCREEN_LIMITS.htmlBytes).optional(),
  })
  .refine(
    ({ element, html, file }) =>
      file === undefined
        ? element !== undefined && html !== undefined
        : element === undefined && html === undefined,
    "Send `element` and `html`, or `file` alone",
  );

const contentSchema = z
  .object({
    screen,
    element: elementSchema,
    /** The element's words, as text. */
    text: textSchema(PROPOSAL_LIMITS.text).optional(),
    /** What its image loads. */
    src: textSchema(PROPOSAL_LIMITS.src).trim().min(1).optional(),
  })
  .refine(({ text, src }) => (text === undefined) !== (src === undefined), "Send `text` or `src`");

const differenceShape = {
  mood: moodSchema.default({}),
  layout: layoutSchema.array().max(PROPOSAL_LIMITS.changes).default([]),
  content: contentSchema.array().max(PROPOSAL_LIMITS.changes).default([]),
  /** The SHA-256 of each screen's file as it was read, by path: one written since refuses. */
  base: z.record(screenPathSchema, sha256Schema).optional(),
};
const written = {
  name: textSchema(PROPOSAL_LIMITS.name).trim().min(1),
  note: textSchema(PROPOSAL_LIMITS.note).trim().default(""),
  ...differenceShape,
};

const namesOnePlace = ({
  screen,
  section,
}: {
  screen?: string | undefined;
  section?: string | undefined;
}) => (screen === undefined) !== (section === undefined);

/** A proposal behind a screen, named by its path, or behind a section. */
export const createProposalSchema = z
  .object({ screen, section: z.uuid().optional(), ...written })
  .refine(namesOnePlace, "Name a `screen` or a `section`");
export type CreateProposalInput = z.output<typeof createProposalSchema>;

/** A proposal written again whole, against the screens as they are now. */
export const changeProposalSchema = z.object(written);
export type ChangeProposalInput = z.output<typeof changeProposalSchema>;

/** `?state=`: every proposal of the board's screens unless one state is asked. */
export const listProposalsQuerySchema = z.object({ state: z.enum(PROPOSAL_STATES).optional() });

/** What a person decides of a proposal, or takes back with `open`. */
export const decideProposalSchema = z.object({
  state: z.enum(PROPOSAL_STATES),
  reason: textSchema(PROPOSAL_LIMITS.reason).trim().default(""),
  /** An agent's alone, and needed of it: the words by which its person decided. */
  said: textSchema(PROPOSAL_LIMITS.reason).trim().min(1).optional(),
  /** Keeps it over what was written on its screens since, where it cannot be put on it. */
  overwrite: z.boolean().default(false),
});
export type DecideProposalInput = z.output<typeof decideProposalSchema>;

/** One element a proposal replaces: `<proposal>.<screen>.<its id in the file>`. */
const mixBlockSchema = z
  .string()
  .regex(/^[0-9a-f-]{36}\.[0-9a-f-]{36}\.[a-z0-9]{6}$/, "A block is <proposal>.<screen>.<element>")
  .refine(
    (block) => block.split(".").slice(0, 2).every(isUuid),
    "A block names a proposal and a screen",
  );

/** What a mix is made of, a proposal each; left out, the screen gives its own. */
export const mixRecipeSchema = z.object({
  mood: z.uuid().optional(),
  layout: z.uuid().optional(),
  content: z.uuid().optional(),
  block: mixBlockSchema.optional(),
});
export type MixRecipe = z.output<typeof mixRecipeSchema>;

/** `?screen=` or `?section=`: the place whose proposals are mixed. */
const mixPlaceShape = { screen: z.uuid().optional(), section: z.uuid().optional() };

export const readMixQuerySchema = mixRecipeSchema
  .extend(mixPlaceShape)
  .refine(namesOnePlace, "Name a `screen` or a `section`");
export type ReadMixQuery = z.output<typeof readMixQuerySchema>;

export const createMixSchema = mixRecipeSchema
  .extend({
    ...mixPlaceShape,
    name: written.name,
    /** The revision of each proposal it takes from, as it was read: one changed since refuses. */
    revisions: z.record(z.uuid(), z.int().positive()),
  })
  .refine(namesOnePlace, "Name a `screen` or a `section`");
export type CreateMixInput = z.output<typeof createMixSchema>;

/** `screen`: one of the proposal's, by its id. `wait`: held until it is drawn, as a screen's image is. */
export const proposalImageQuerySchema = z.object({
  screen: z.uuid(),
  size: z.enum(IMAGE_SIZES).default("small"),
  wait: booleanQuerySchema.optional(),
});
export type ProposalImageQuery = z.output<typeof proposalImageQuerySchema>;

/** A link to some places of a board, for one client (PRP-19). */
export const createProposalLinkSchema = z.object({
  name: textSchema(PROPOSAL_LIMITS.linkName).trim().min(1),
  places: z.uuid().array().min(1).max(PROPOSAL_LIMITS.linkPlaces),
  days: z.literal(LINK_DAYS),
});
export type CreateProposalLinkInput = z.output<typeof createProposalLinkSchema>;

/** 32 random bytes in base64url. */
const linkTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Not a link's token");
export const clientProposalsQuerySchema = z.object({ token: linkTokenSchema });

/** The one a client prefers, and why (PRP-20). */
export const sendOpinionSchema = z.object({
  token: linkTokenSchema,
  proposal: z.uuid(),
  /** The version of it they looked at: another since refuses. */
  version: z.string().min(1).max(PROPOSAL_LIMITS.version),
  words: textSchema(PROPOSAL_LIMITS.opinion).trim().default(""),
});
export type SendOpinionInput = z.output<typeof sendOpinionSchema>;
