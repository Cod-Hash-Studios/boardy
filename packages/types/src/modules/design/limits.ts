/** The bounds of a board's design survey, read by the API and the agents alike. */
export const DESIGN_LIMITS = {
  /** The files one survey or one change reads, screens and the parts they include together. */
  files: 300,
  /** And their bytes. */
  bytes: 12_000_000,
  /** The files one check reads. */
  checked: 20,
  /** The distinct values of a kind one survey gathers, the most used first; the others are counted. */
  gathered: 2000,
  /** The repeated blocks one survey tells, the most scattered first. */
  blocks: 12,
  /** How often a block is drawn before it is told. */
  blockUses: 3,
  /** How far a colour may look from the token proposed for it: OKLab's distance, black to white being 1. */
  colorDistance: 0.03,
  /** And a length, as a share of the token's. */
  lengthDistance: 0.1,
  /** The lines one change applies, and the values each replaces. */
  lines: 200,
  values: 200,
  tokenName: 64,
  /** The themes tokens brought to a sheet are given values under. */
  themes: 100,
  /** The themes one block of a sheet says at once: each of its tokens is worth something under each. */
  themesAtOnce: 20,
  /** What a file of tokens weighs, the values it gives, and how many of each answer are told. */
  importBytes: 1_000_000,
  importValues: 4000,
  importTold: 500,
  /** A component's settings, the values of each, and its states. */
  settings: 20,
  settingValues: 40,
  states: 10,
  /** The files of components that stand one in another: a page's, then one its file uses, and so on. */
  componentLevels: 4,
  /** The parts one check knows again, and their bytes: a board that holds more is not told of redrawn ones. */
  knownParts: 100,
  knownPartsBytes: 2_000_000,
  /** The words a use of one is given by hand. */
  words: 10_000,
  /** The components taken from another board at once, and the boards told to take them from. */
  taken: 100,
  libraries: 200,
  /** The tokens, and the parts, told as changed since a delivery; the others are counted. */
  told: 200,
  /** Of a screen, the parts and the tokens named; of a part, the screens. The others are counted. */
  toldIn: 20,
  /** What is told of a token's name or of its value, in signs. */
  toldSigns: 500,
  /** What a check tells of one file's components. */
  faults: 20,
} as const;
