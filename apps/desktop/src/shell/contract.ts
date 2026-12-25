import type { Locale } from "@app/types";
import { z } from "zod";

/** What the shell's own page and the main process say to each other, and nothing else. */

/** Signed out: to begin, the browser opened and not back yet, or back with a code refused. */
export type SignInStage = "sign-in" | "waiting" | "refused";

/** What stands in place of the document. */
export type Panel = SignInStage | "unreachable";

export interface PaletteEntry {
  readonly id: string;
  readonly group: "tabs" | "closed" | "actions";
  readonly label: string;
}

export interface ShellState {
  readonly locale: Locale;
  /** macOS draws its three buttons over the strip. */
  readonly mac: boolean;
  /** The desktop shows through the strip. */
  readonly glass: boolean;
  readonly tabs: readonly { readonly id: number; readonly title: string }[];
  readonly active: number | null;
  readonly panel: Panel | null;
  /** `null` while it is closed. */
  readonly palette: readonly PaletteEntry[] | null;
}

const tab = z.int().nonnegative();

export const commandSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ready") }),
  z.strictObject({ kind: z.literal("new-tab") }),
  z.strictObject({ kind: z.literal("select"), tab }),
  z.strictObject({ kind: z.literal("close"), tab }),
  z.strictObject({ kind: z.literal("move"), tab, to: z.int().nonnegative() }),
  z.strictObject({ kind: z.literal("panel") }),
  z.strictObject({ kind: z.literal("dismiss") }),
  z.strictObject({ kind: z.literal("pick"), id: z.string().max(100) }),
]);
export type Command = z.infer<typeof commandSchema>;

export interface ShellBridge {
  send(command: Command): void;
  onState(show: (state: ShellState) => void): void;
}
