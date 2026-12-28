import { CLAUDE_ENVIRONMENT, claudeArguments, LINK_VARIABLE } from "@app/agents/arguments";
import { wordsFor } from "@app/agents/instructions";
import type { Kept } from "@app/agents/kept";
import { runProgram } from "@app/agents/program";
import type { RunnerTurn } from "@app/agents/runner";
import { type Held, Runs } from "@app/agents/runs";
import { claudeReader } from "@app/agents/steps";
import type { LocalRun, LocalRunAnswer } from "@app/types/modules/agents/local";
import type { HostedRunEvent } from "@app/types/modules/hosted/dto";
import { DAY, SECOND } from "@app/utils/time";
import type { People } from "./people";
import { Places } from "./places";
import { publicPages, type Resolve } from "./public-pages";

const HEARTBEAT = 20 * SECOND;
/** A conversation nobody goes on with leaves the memory: it is read from the disk again. */
const LET_GO_AFTER = DAY;

interface Person {
  readonly runs: Runs;
  readonly gone: Set<Promise<void>>;
  usedAt: number;
}

export interface TurnLimits {
  /** Programs drawing at a time on this machine: its memory decides. */
  readonly atOnce: number;
  /** Turns one person may have, waiting ones included. */
  readonly each: number;
  /** Turns waiting for a place. */
  readonly waiting: number;
  readonly lasts: number;
}

/** Each person's conversations, put away at each turn (`Kept`); their turns, some at a time. */
export class Turns {
  readonly #people: People;
  readonly #kept: Kept;
  readonly #limits: TurnLimits;
  readonly #resolve: Resolve;
  readonly #places: Places;
  readonly #held = new Map<string, Person>();
  readonly #listeners = new Set<(person: string, boardId: string) => void>();
  #processes = 0;

  constructor(people: People, kept: Kept, limits: TurnLimits, resolve: Resolve) {
    this.#people = people;
    this.#kept = kept;
    this.#limits = limits;
    this.#resolve = resolve;
    this.#places = new Places(limits.atOnce);
  }

  get processes(): number {
    return this.#processes;
  }

  #of(person: string): Person {
    for (const [key, { runs, usedAt }] of this.#held)
      if (Date.now() - usedAt > LET_GO_AFTER && runs.underWay === 0) this.#held.delete(key);
    let held = this.#held.get(person);
    if (!held) {
      const runs = new Runs(
        ({ boardId }) => {
          for (const listener of this.#listeners) listener(person, boardId);
        },
        (conversation) => this.#kept.write(person, conversation),
      );
      held = { runs, gone: new Set(), usedAt: Date.now() };
      this.#held.set(person, held);
    }
    held.usedAt = Date.now();
    return held;
  }

  /** The same, with what was said on this board before this process began. */
  async #on(person: string, boardId: string): Promise<Person> {
    if (!this.#of(person).runs.of(boardId)) {
      const kept = await this.#kept.read(person, boardId);
      if (kept) this.#of(person).runs.restore(kept);
    }
    return this.#of(person);
  }

  /** `null`: too many, of this person's or of everyone's. */
  async begin(person: string, turn: RunnerTurn): Promise<LocalRunAnswer | null> {
    const { runs, gone } = await this.#on(person, turn.boardId);
    if (runs.of(turn.boardId)?.running) return { ok: false, fault: "busy" };
    if (runs.underWay >= this.#limits.each || this.#places.waiting >= this.#limits.waiting)
      return null;
    return runs.run({ ...turn, agent: "claude-code" }, async (held) => {
      if ((await this.#people.status(person)).state === "signed-out") return "signed-out";
      // Answered at once: the page hears of the wait, then of the drawing, as it happens.
      const drawn = this.#draw(person, turn, held).catch(() =>
        held.step({ kind: "ended", fault: "unknown" }),
      );
      gone.add(drawn);
      void drawn.finally(() => gone.delete(drawn));
      return null;
    });
  }

  /** From its place in the line until the program is gone. */
  async #draw(person: string, turn: RunnerTurn, { step, signal, session, told }: Held) {
    const leave = await this.#places.take(signal, () => step({ kind: "queued", waits: true }));
    if (!leave) return;
    step({ kind: "queued", waits: false });
    const over = new AbortController();
    const late = setTimeout(() => {
      step({ kind: "ended", fault: "unknown" });
      over.abort();
    }, this.#limits.lasts);
    try {
      const links = await publicPages(turn.links, this.#resolve);
      const { connector, secret } = turn;
      const { env, ...command } = this.#people.command(
        person,
        claudeArguments({ connector, links, session }),
      );
      await new Promise<void>((resolve) => {
        this.#processes++;
        const ended = () => {
          this.#processes--;
          resolve();
        };
        void runProgram(
          {
            ...command,
            env: { ...env, ...CLAUDE_ENVIRONMENT, [LINK_VARIABLE]: secret },
            words: wordsFor({ ...turn, links }, session !== null && told),
            read: claudeReader(),
          },
          {
            signal: AbortSignal.any([signal, over.signal]),
            step: (said) => {
              // Asked of the program again: the page then offers to plug it back in.
              if (said.kind === "ended" && said.fault === "signed-out") this.#people.forget(person);
              step(said);
            },
          },
          ended,
        ).then((isStarted) => {
          if (!isStarted) step({ kind: "ended", fault: "missing" });
        });
      });
    } finally {
      clearTimeout(late);
      leave();
    }
  }

  stop(person: string, boardId: string): void {
    this.#held.get(person)?.runs.stop(boardId);
  }

  /** Every turn of theirs stopped, its program gone, and every conversation forgotten. */
  async forget(person: string): Promise<void> {
    const held = this.#held.get(person);
    if (held) {
      held.runs.forget();
      await Promise.all(held.gone);
      this.#held.delete(person);
    }
    await this.#kept.forget(person);
  }

  /** The run as it stands, then whole at each change, the last one alone when several come at once. */
  async *follow(
    person: string,
    boardId: string,
    signal: AbortSignal,
  ): AsyncGenerator<HostedRunEvent> {
    await this.#on(person, boardId);
    let wake = () => {};
    let last: LocalRun | null | undefined;
    const heard = (who: string, board: string) => {
      if (who === person && board === boardId) wake();
    };
    const leave = () => wake();
    this.#listeners.add(heard);
    signal.addEventListener("abort", leave);
    try {
      while (!signal.aborted) {
        const run = this.#held.get(person)?.runs.of(boardId) ?? null;
        if (run !== last) {
          last = run;
          yield { type: "run", run: run && { ...run, moments: run.moments.map(whole) } };
          continue;
        }
        if (!run?.running) return;
        let beat: ReturnType<typeof setTimeout> | undefined;
        const isSilent = await new Promise<boolean>((resolve) => {
          wake = () => resolve(false);
          beat = setTimeout(() => resolve(true), HEARTBEAT);
        });
        clearTimeout(beat);
        if (isSilent) yield { type: "heartbeat" };
      }
    } finally {
      this.#listeners.delete(heard);
      signal.removeEventListener("abort", leave);
    }
  }
}

type SentRun = NonNullable<Extract<HostedRunEvent, { type: "run" }>["run"]>;

/** A moment as the wire's schema types it: the same, its lists its own. */
const whole = (moment: LocalRun["moments"][number]) =>
  structuredClone(moment) as SentRun["moments"][number];
