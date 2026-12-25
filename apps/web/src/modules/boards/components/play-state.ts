import {
  CHANNEL_LIMITS,
  type ScreenCommand,
  type ScreenMessage,
} from "@app/types/modules/screens/channel";

type Values = Extract<ScreenCommand, { type: "state" }>["values"];
type Changes = Extract<ScreenMessage, { type: "state" }>["changes"];

/** How long the changes of every page wait, to be told at once: one displayed frame. */
const TELL_MS = 16;

/**
 * What the screens of a prototype share while one plays it (PRO-16): in memory, gone with the player.
 * Its values are the pages' own words, handed from one to the other and never read here.
 */
export class PlayState {
  #values: ReadonlyMap<string, string> = new Map();
  readonly #pages = new Set<() => void>();
  #telling: ReturnType<typeof setTimeout> | undefined;

  /** A page is told what is held as it comes, then whenever that changes, until it leaves. */
  join(tell: (values: Values) => void): () => void {
    const page = () => tell(Object.fromEntries(this.#values));
    this.#pages.add(page);
    page();
    return () => {
      this.#pages.delete(page);
    };
  }

  /**
   * A page's changes, all of them or, past the bounds, none. Every page is told, the one that
   * changed it too, whose word was kept or not.
   */
  change(changes: Changes): void {
    const next = new Map(this.#values);
    for (const [key, text] of Object.entries(changes)) {
      if (text === null) next.delete(key);
      else next.set(key, text);
    }
    let weight = 0;
    for (const [key, text] of next) weight += key.length + text.length;
    if (next.size <= CHANNEL_LIMITS.stateKeys && weight <= CHANNEL_LIMITS.state)
      this.#values = next;
    this.#telling ??= setTimeout(() => {
      this.#telling = undefined;
      for (const page of this.#pages) page();
    }, TELL_MS);
  }
}
