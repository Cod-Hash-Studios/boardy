import {
  type LocalRun,
  type LocalRunAnswer,
  type LocalRunFault,
  type LocalRunInput,
  type LocalRunMoment,
  readBrief,
} from "@app/types/modules/agents/local";
import type { Step } from "./steps";

/** What a run is given: the conversation it goes on with, and where it says each step. `S` names it. */
export interface Held<S = string> {
  readonly session: S | null;
  /** Its agent was told how to draw already, in this session: a brief alone does not. */
  readonly told: boolean;
  step(step: Exclude<Step, { kind: "session" }> | { kind: "session"; id: S }): void;
  /** Aborted by the person, or as the app quits. */
  readonly signal: AbortSignal;
}

/** Starts an agent, and answers why it could not; `null` once it draws. */
export type Start<S = string> = (held: Held<S>) => Promise<LocalRunFault | null>;

interface Conversation<S> {
  run: LocalRun;
  readonly organizationId: string;
  session: S | null;
  told: boolean;
}

/** A page is sent the whole run at each change: a long conversation loses its oldest. */
const MOMENTS_MAX = 400;

/** The conversations held on each board, one drawing at a time on each, until what holds them quits. */
export class Runs<S = string> {
  readonly #changed: (run: LocalRun) => void;
  readonly #conversations = new Map<string, Conversation<S>>();
  readonly #underWay = new Map<string, AbortController>();

  constructor(changed: (run: LocalRun) => void) {
    this.#changed = changed;
  }

  of(boardId: string): LocalRun | null {
    return this.#conversations.get(boardId)?.run ?? null;
  }

  async run(input: LocalRunInput, start: Start<S>): Promise<LocalRunAnswer> {
    const { boardId, agent, organizationId, words, brief = false } = input;
    if (this.#underWay.has(boardId)) return { ok: false, fault: "busy" };
    const stop = new AbortController();
    this.#underWay.set(boardId, stop);
    const held = this.#conversations.get(boardId);
    const again = held?.run.agent === agent && held.organizationId === organizationId;
    const conversation: Conversation<S> = {
      organizationId,
      session: again ? held.session : null,
      told: again && held.told,
      run: {
        boardId,
        agent,
        running: true,
        startedAt: new Date().toISOString(),
        moments: [...(again ? held.run.moments : []), { kind: "asked", words }],
      },
    };
    const add = (moment: LocalRunMoment, running = true) => {
      const { waiting: _, ...run } = conversation.run;
      conversation.run = {
        ...run,
        running,
        moments: [...conversation.run.moments, moment].slice(-MOMENTS_MAX),
      };
      if (this.#conversations.get(boardId) === conversation) this.#changed(conversation.run);
    };
    const end = (fault: LocalRunFault | "stopped" | null) => {
      if (!conversation.run.running) return;
      // A session its program no longer finds would fail each time.
      if (fault === "unknown") {
        conversation.session = null;
        conversation.told = false;
      }
      if (this.#underWay.get(boardId) === stop) this.#underWay.delete(boardId);
      add({ kind: "ended", fault }, false);
    };
    stop.signal.addEventListener("abort", () => end("stopped"));
    const step: Held<S>["step"] = (said) => {
      if (said.kind === "session") conversation.session = said.id;
      else if (!conversation.run.running) return;
      else if (said.kind === "ended") end(said.fault);
      else if (said.kind === "queued") {
        const { waiting: _, ...run } = conversation.run;
        conversation.run = said.waits ? { ...run, waiting: true as const } : run;
        if (this.#conversations.get(boardId) === conversation) this.#changed(conversation.run);
      } else if (said.kind === "strayed") {
        end("unknown");
        stop.abort();
      } else {
        const wondered = brief && said.kind === "said" ? readBrief(said.text) : null;
        add(wondered ? { kind: "wondered", ...wondered } : said);
      }
    };
    const fault = await start({
      session: conversation.session,
      told: conversation.told,
      step,
      signal: stop.signal,
    }).catch((): LocalRunFault => "unknown");
    if (fault || stop.signal.aborted) {
      if (this.#underWay.get(boardId) === stop) this.#underWay.delete(boardId);
      return { ok: false, fault: fault ?? "refused" };
    }
    if (!brief) conversation.told = true;
    this.#conversations.set(boardId, conversation);
    this.#changed(conversation.run);
    return { ok: true };
  }

  stop(boardId: string): void {
    this.#underWay.get(boardId)?.abort();
  }

  /** Those that draw, or wait to. */
  get underWay(): number {
    return this.#underWay.size;
  }

  /** Every run stopped and every conversation forgotten: the person signed out, or the app quits. */
  forget(): void {
    this.#conversations.clear();
    for (const stop of this.#underWay.values()) stop.abort();
  }
}
