/** What a survey groups: a colour, a text's size, a corner. */
export const DESIGN_KINDS = ["color", "size", "radius"] as const;
export type DesignKind = (typeof DESIGN_KINDS)[number];

/** What a token of the sheet is for; `other` for what neither its value nor its name says. */
export const TOKEN_KINDS = [
  "color",
  "size",
  "spacing",
  "radius",
  "shadow",
  "font",
  "other",
] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

/** Why a file keeps what a change would have taken. */
export const DESIGN_SKIPS = [
  /** The part shows in screens the change does not hold, or keeps for a reason of their own. */
  "shown_elsewhere",
  /** The screen, or a part of it, gives one of the names a value of its own. */
  "own_name",
  /** The screen loads no sheet, and has no `<head>` to load it from. */
  "no_head",
  /** The screen loads no sheet, and this one holds rules beside its variables. */
  "sheet_rules",
] as const;
export type DesignSkip = (typeof DESIGN_SKIPS)[number];

/** Why a value of a file of tokens is not brought to the project's sheet. */
export const TOKEN_SKIPS = [
  /** No CSS variable, or no theme, bears such a name, or another token of the file bears it already. */
  "name",
  /** It is no value written alone: an address, an expression, a word of the cascade, one too long. */
  "value",
  /** Its type has no writing as one value: a whole typography, a gradient, a yes or no. */
  "type",
  /** It names a token that neither the file nor the project has, or one made of itself. */
  "reference",
  /** It holds for a width or for one place of the page. */
  "place",
  /** A theme alone gives it, worth nothing outside. */
  "base",
  /** The project's sheet gives it by a rule of its own. */
  "own",
] as const;
export type TokenSkip = (typeof TOKEN_SKIPS)[number];

/** What a file asks of a component that its part does not hold, or does wrong itself. */
export const COMPONENT_FAULTS = [
  /** No part of the board bears its name. */
  "missing",
  /** Its settings are not read: no JSON, or not of their form. */
  "unreadable",
  /** Its file has no element of its own to write its settings on, or several. */
  "root",
  "unknown_setting",
  "unknown_value",
  "unknown_state",
  "unknown_slot",
  /** It is given words or elements, and shows none. */
  "no_slot",
  /** Its closing tag is missing. */
  "unclosed",
  "inside_itself",
  "too_deep",
  /** A screen shows again a value its component lets it show once: a second main button. */
  "repeated",
] as const;
export type ComponentFault = (typeof COMPONENT_FAULTS)[number];

/** The design systems a board may start from. */
export const DESIGN_KITS = ["plain", "paper", "bright"] as const;
export type DesignKit = (typeof DESIGN_KITS)[number];
