import type {
  ComponentChangeInput,
  TokensChangeInput,
  TokensImportInput,
} from "@app/types/modules/design/inputs";

/** What was asked of a board's design, to ask it again as it was. */
export type DesignAsked =
  | { kind: "component"; name: string; input: ComponentChangeInput }
  | { kind: "tokens"; input: TokensChangeInput }
  | { kind: "import"; input: TokensImportInput };

/** A change of the design as the API answered it. */
export interface DesignChange {
  /** What takes it back (DSG-03); `null` when nothing differed. */
  id: string | null;
  /** The version of its file it was read against, and the one it left. */
  from: string;
  sha256: string;
  asked: DesignAsked;
}

/**
 * Keeps a change made from a board's panel among those its ⌘Z takes back (BRD-61). `write` sends it
 * in its turn, given which version to read it against; the answer is `null` when it was refused, and
 * holds the way back from it, `null` when nothing differed.
 */
export type KeepDesign = (
  path: string,
  write: (latest: (sha256: string) => string) => Promise<DesignChange | null>,
) => Promise<{ sha256: string; undo: (() => void) | null } | null>;
