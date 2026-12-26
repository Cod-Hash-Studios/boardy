import type { TakeBackInput } from "@app/types/modules/screens/inputs";
import type { DesignAsked } from "@/lib/design-change";
import type { Placed } from "../canvas/sending";
import { HISTORY_BOUND, type History } from "../engine/history";
import type { ElementPick } from "./layer-rows";

/** A change this tab made of a screen's elements: what takes it back, and what was picked around it. */
export interface ElementStep {
  screenId: string;
  path: string;
  /** The version it was read against, as `undo` names the one it left. */
  from: string;
  undo: TakeBackInput;
  before: ElementPick["nodes"];
  after: ElementPick["nodes"];
}

/** One made to the design from the board's panels: a component's settings, the project's tokens. */
export interface DesignStep {
  /** The one file it wrote: a screen, a component, the project's sheet. */
  path: string;
  from: string;
  /** `id`: what takes it back; `null` once it is, when asking the same again makes it. */
  undo: { id: string | null; sha256: string };
  asked: DesignAsked;
  /** What was picked in the screen it wrote, whose places it moves none of. */
  pick: Pick<ElementPick, "screenId" | "nodes"> | null;
}

/** Things sent to another page of the board, or brought back from it (BRD-72). */
export interface SentStep {
  /** The page they are on, and where. */
  on: string;
  are: readonly Placed[];
  /** The page they go back to, and where. */
  to: string;
  were: readonly Placed[];
  /** The revision of the page they are on that brought them there. */
  base: number;
  /** The one of them the prototype of the page they left started at. */
  starts: string | null;
}

export type PageStep = ElementStep | DesignStep | SentStep;

/** The file a step wrote; none for what was sent. */
const pathOf = (step: PageStep | null) => (step && "path" in step ? step.path : null);

/**
 * Takes one back, answering what makes it again; `null` when it never will be, its file no longer the
 * one it left, and the step itself when that failed and may be asked again.
 */
export type TakeBack<Step extends PageStep = PageStep> = (step: Step) => Promise<Step | null>;

interface BoardDoor {
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

/**
 * The page's undo as one: the changes made by hand in its screens and to its design among the
 * gestures the board keeps (BRD-61). Each remembers the gesture it came after, so they go back in
 * the order they were made, a gesture's own history unchanged. Only this tab's: another's change is
 * in no stack.
 */
export class PageSteps {
  readonly #history: History;
  /** `after`: the newest of the board's gestures when it was made. */
  #undo: { step: PageStep; after: string | undefined }[] = [];
  /** What was taken back, in order, `null` for a gesture of the board's own. */
  #redo: (PageStep | null)[] = [];
  /** The board's gestures counted when `#redo` was last true: one more empties it. */
  #counted: number;
  /** The version this tab last left each file at. */
  readonly #left = new Map<string, string>();
  /** By version made here without moving a place, the one it came from first. */
  readonly #origins = new Map<string, string>();
  #queue: Promise<unknown> = Promise.resolve();
  #waiting = 0;
  readonly #listeners = new Set<() => void>();

  constructor(history: History) {
    this.#history = history;
    this.#counted = history.generation;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    const off = this.#history.subscribe(listener);
    return () => {
      this.#listeners.delete(listener);
      off();
    };
  };

  get canUndo(): boolean {
    return this.#undo.length > 0 || this.#history.canUndo;
  }

  get canRedo(): boolean {
    return (this.#taken().at(-1) ?? null) !== null || this.#history.canRedo;
  }

  /** A change, made or taken back, is on its way: its file may be read before it is known here. */
  get isBusy(): boolean {
    return this.#waiting > 0;
  }

  /** Whether a place holds the same element in both versions: only changes made here part them, that moved none. */
  isAlike(one: string, other: string): boolean {
    return this.#originOf(one) === this.#originOf(other);
  }

  #originOf(sha256: string): string {
    return this.#origins.get(sha256) ?? sha256;
  }

  /**
   * A change written in its turn, then kept through `record` where it was asked for: a gesture made
   * before its answer is newer. ⌘Z pressed meanwhile waits for it. `latest`: the version one asked
   * for is read against, the one those before it in the queue left when they moved no place. `path`:
   * the file it writes, `null` for none.
   */
  write<T>(
    path: string | null,
    change: (record: (step: PageStep) => void, latest: (sha256: string) => string) => Promise<T>,
  ): Promise<T> {
    const { generation } = this.#history;
    const asked = this.#newest;
    const was = this.#left.get(path ?? "");
    return this.#inOrder(() => {
      // With no gesture since, one taken back since is the one it no longer comes after.
      const after = this.#history.generation === generation ? this.#newest : asked;
      const left = this.#left.get(path ?? "");
      return change(
        (step) => {
          this.#redo = [];
          this.#counted = this.#history.generation;
          this.#push(step, after);
        },
        (sha256) => (left && left !== was && this.isAlike(left, sha256) ? left : sha256),
      );
    });
  }

  #inOrder<T>(task: () => Promise<T>): Promise<T> {
    this.#waiting += 1;
    const run = this.#queue.then(task).finally(() => {
      this.#waiting -= 1;
      this.#notify();
    });
    this.#queue = run.catch(() => undefined);
    this.#notify();
    return run;
  }

  get #newest(): string | undefined {
    return this.#history.top()?.id;
  }

  undo(door: BoardDoor, take: TakeBack): Promise<void> {
    const { generation } = this.#history;
    const pressed = this.#newest;
    return this.#inOrder(async () => {
      // A gesture made since the press is newer than it, and never what it takes back.
      const isLate = this.#history.generation !== generation;
      const newest = isLate ? pressed : this.#newest;
      const last = this.#undo.at(-1);
      if (last && (newest === undefined || last.after === newest))
        return this.#takeBack(last.step, take);
      if (isLate || newest === undefined) return;
      await door.undo();
      this.#taken().push(null);
      this.#notify();
    });
  }

  /** The one named, whatever was done since: a toast's « Annuler ». */
  undoOnly<Step extends PageStep>(step: Step, take: TakeBack<Step>): Promise<void> {
    return this.#inOrder(() => this.#takeBack(step, take));
  }

  redo(door: BoardDoor, take: TakeBack): Promise<void> {
    return this.#inOrder(async () => {
      const taken = this.#taken();
      const step = taken.at(-1) ?? null;
      const again = step && (await take(step));
      if (step && again === step) return;
      taken.pop();
      if (!step) return door.redo();
      if (again) this.#push(again, this.#newest);
      else this.#lose(step);
    });
  }

  async #takeBack<Step extends PageStep>(step: Step, take: TakeBack<Step>): Promise<void> {
    if (!this.#undo.some((one) => one.step === step)) return;
    const back = await take(step);
    if (back === step) return;
    this.#undo = this.#undo.filter((one) => one.step !== step);
    if (!back) return this.#lose(step);
    this.#made(back);
    this.#taken().push(back);
  }

  #made(step: PageStep): void {
    if (!("path" in step)) return;
    this.#left.set(step.path, step.undo.sha256);
    // One that picks nothing, the page's own among them, may move any place.
    const isInPlace =
      "asked" in step
        ? step.pick !== null
        : step.before.length > 0 && samePlaces(step.before, step.after);
    if (isInPlace) this.#origins.set(step.undo.sha256, this.#originOf(step.from));
  }

  /** Someone else wrote its file: what came before is read against files that are gone too. */
  #lose(lost: PageStep): void {
    const path = pathOf(lost);
    if (path !== null) {
      this.#undo = this.#undo.filter(({ step }) => pathOf(step) !== path);
      this.#redo = this.#redo.filter((step) => pathOf(step) !== path);
    }
    this.#notify();
  }

  #taken(): (PageStep | null)[] {
    if (this.#counted !== this.#history.generation) {
      this.#redo = [];
      this.#counted = this.#history.generation;
    }
    return this.#redo;
  }

  #push(step: PageStep, after: string | undefined): void {
    this.#made(step);
    this.#undo.push({ step, after });
    if (this.#undo.length > HISTORY_BOUND) this.#undo.shift();
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}

export const samePlaces = (a: ElementPick["nodes"], b: ElementPick["nodes"]) =>
  a.length === b.length && a.every(({ at }, i) => at === b[i]?.at);

const kept = new WeakMap<History, PageSteps>();

/** Those of a page, kept as long as its history is: across its surface's remounts, never a sign-out. */
export function stepsOf(history: History): PageSteps {
  let steps = kept.get(history);
  if (!steps) {
    steps = new PageSteps(history);
    kept.set(history, steps);
  }
  return steps;
}
