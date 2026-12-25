import {
  CHANNEL_LIMITS,
  type ScreenCommand,
  type ScreenMessage,
} from "@app/types/modules/screens/channel";

/** How long a screen changed by its own page is not reloaded by the change coming back. */
const OWN_EDIT_MS = 10_000;

/** The version an address names (`?v=`), one more at each change of what its page shows. */
export const versionIn = (url: string | null): number => Number(/[?&]v=(\d+)/.exec(url ?? "")?.[1]);

interface Asked {
  n: number;
  url: string;
  own: boolean;
  /** Its changes refused, each heard once more from it whatever has the pointer since. */
  owed: number;
  timer: ReturnType<typeof setTimeout>;
}

/** What an update asked of a page came to: whether it shows the address, and where it is scrolled. */
export interface Answer {
  url: string;
  shown: boolean;
  scroll: { x: number; y: number } | null;
}

/** The files written since a page was laid, asked of it in place, and the changes it made itself. */
export class PageUpdates {
  /** What each page was last asked to show in place, until it answers. */
  readonly #updates = new Map<string, Asked>();
  /** The screens a change of whose own page is being written. */
  readonly #writing = new Set<string>();
  /** The screens whose last change was one refused, sent again: refused twice, it is not a third time. */
  readonly #resent = new Set<string>();
  /** Screens changed by their own page, until when and up to which version it shows them already. */
  readonly #own = new Map<string, { until: number; upTo: number }>();
  readonly #isTyping: (id: string) => boolean;
  readonly #ended: (id: string, answer: Answer) => void;

  /** `isTyping`: words are typed in a screen's page; `ended`: an update answered, or given up on. */
  constructor(isTyping: (id: string) => boolean, ended: (id: string, answer: Answer) => void) {
    this.#isTyping = isTyping;
    this.#ended = ended;
  }

  /** The last version a screen's own page made of it, while its change comes back: past it, another's. */
  ownUpTo(id: string): number {
    const own = this.#own.get(id);
    return own && own.until > Date.now() ? own.upTo : 0;
  }

  /** Whether the words of a change refused are awaited from a screen's page. */
  isOwed(id: string): boolean {
    return (this.#updates.get(id)?.owed ?? 0) > 0;
  }

  /** A screen changed by its own page, which showed `shown`, on its way: it shows it already, no reload. */
  ownEditing(id: string, shown: string | null): void {
    const asked = this.#updates.get(id);
    if (asked && asked.owed > 0) {
      asked.owed--;
      this.#resent.add(id);
    } else this.#resent.delete(id);
    const upTo = Math.max(this.ownUpTo(id), versionIn(asked?.url ?? shown) || 0) + 1;
    this.#own.set(id, { until: Date.now() + OWN_EDIT_MS, upTo });
    this.#writing.add(id);
  }

  /** A screen's change by its own page is written, or refused: it is on its way no more. */
  arrived(id: string): void {
    this.#writing.delete(id);
  }

  written(id: string): void {
    const upTo = this.#own.get(id)?.upTo ?? 0;
    this.#own.set(id, { until: Date.now() + OWN_EDIT_MS, upTo });
  }

  refused(id: string): void {
    this.#own.delete(id);
  }

  /**
   * What a page is told to take a file written in place: `shown`, the address it shows; `isWhole`,
   * its page was written from the machine; `own` and `refused`, of a change it made itself.
   */
  ask(
    id: string,
    n: number,
    url: string,
    {
      shown,
      isWhole,
      own,
      refused,
    }: { shown: string | null; isWhole: boolean; own: boolean; refused: boolean },
  ): ScreenCommand {
    const was = this.#updates.get(id);
    this.drop(id);
    // One change since what it shows, or none told yet: of several, one may be of what it loads.
    const since = versionIn(url) - versionIn(shown);
    const again = isWhole || !(since === 1 || (refused && since === 0));
    const asked = {
      n,
      url,
      own: own && since === 1 && was?.own !== false,
      owed: (was?.owed ?? 0) + (refused && !this.#resent.has(id) ? 1 : 0),
      timer: setTimeout(() => this.#late(id), CHANNEL_LIMITS.answerMs),
    };
    this.#updates.set(id, asked);
    return { type: "update", n: asked.n, url, again, refused };
  }

  drop(id: string): void {
    clearTimeout(this.#updates.get(id)?.timer);
    this.#updates.delete(id);
  }

  /** No answer in time: words typed there, or on their way, are waited for; nothing else is. */
  #late(id: string): void {
    const asked = this.#updates.get(id);
    if (!asked) return;
    if (this.#isTyping(id) || this.#writing.has(id))
      asked.timer = setTimeout(() => this.#late(id), CHANNEL_LIMITS.answerMs);
    else this.#end(id, asked.own, null);
  }

  updated(id: string, said: Extract<ScreenMessage, { type: "updated" }>): void {
    const asked = this.#updates.get(id);
    if (asked?.n === said.n) this.#end(id, said.done || (asked.own && !said.moved), said.scroll);
  }

  #end(id: string, shown: boolean, scroll: { x: number; y: number } | null): void {
    const asked = this.#updates.get(id);
    this.drop(id);
    if (asked) this.#ended(id, { url: asked.url, shown, scroll });
  }

  dispose(): void {
    for (const id of [...this.#updates.keys()]) this.drop(id);
  }
}
