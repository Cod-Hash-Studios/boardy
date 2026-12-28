import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { providerAddressOf, type RunnerCodeAnswer } from "@app/agents/runner";
import type { HostedWay } from "@app/types/modules/hosted/enums";
import { SECOND } from "@app/utils/time";
import type { People } from "./people";

/** The program's own flag for each: all three stay open, as it ships them. */
const FLAGS: Readonly<Record<HostedWay, string>> = {
  plan: "--claudeai",
  console: "--console",
  sso: "--sso",
};

/** Its sentence on half a code, after which it goes on waiting. */
const HALF = /full code/i;
/** The provider answers the program within this, or the sign-in is over. */
const ANSWERED_WITHIN = 45 * SECOND;
const REFUSED: RunnerCodeAnswer = { accepted: false, reason: "refused" };

interface Waiting {
  readonly child: ChildProcessWithoutNullStreams;
  /** Its exit code, once it is gone. */
  readonly gone: Promise<number | null>;
}

/**
 * A person signs in to the program itself (`claude auth login`), on its provider's page. We show the
 * address it prints and hand it the code it asks for, which is held by no variable past that line.
 * Nothing it prints leaves here but that address.
 */
export class SignIns {
  readonly #people: People;
  readonly #lasts: number;
  readonly #address: number;
  readonly #waiting = new Map<string, Waiting>();

  constructor(people: People, { lasts, address }: { lasts: number; address: number }) {
    this.#people = people;
    this.#lasts = lasts;
    this.#address = address;
  }

  /** The provider's address, or `null`. Another one of theirs still waiting is over. */
  async begin(person: string, way: HostedWay): Promise<string | null> {
    await this.end(person);
    await this.#people.make(person);
    const { file, args, cwd, env } = this.#people.command(person, ["auth", "login", FLAGS[way]]);
    const child = spawn(file, args, { cwd, env, detached: true });
    const gone = new Promise<number | null>((resolve) => {
      child.once("error", () => resolve(null));
      child.once("exit", (code) => resolve(code));
    });
    child.stdin.on("error", () => {});
    child.stderr.resume();
    const waiting: Waiting = { child, gone };
    this.#waiting.set(person, waiting);
    const late = setTimeout(() => stop(child), this.#lasts);
    void gone.then(async (code) => {
      clearTimeout(late);
      // Another began meanwhile: the folder is its own.
      if (this.#waiting.get(person) !== waiting) return;
      this.#waiting.delete(person);
      this.#people.forget(person);
      if (code !== 0) await this.#leave(person);
    });
    const address = await new Promise<string | null>((resolve) => {
      let printed = "";
      const none = setTimeout(() => resolve(null), this.#address);
      const read = (chunk: Buffer) => {
        printed = (printed + chunk).slice(0, 16_000);
        // Whole once its line is.
        const found = providerAddressOf(printed.slice(0, printed.lastIndexOf("\n") + 1));
        if (!found) return;
        child.stdout.off("data", read).resume();
        clearTimeout(none);
        resolve(found);
      };
      child.stdout.on("data", read);
      void gone.then(() => {
        clearTimeout(none);
        resolve(null);
      });
    });
    if (!address) stop(child);
    return address;
  }

  /** Nobody signed in: nothing is left of it. */
  async #leave(person: string): Promise<void> {
    const { state } = await this.#people.status(person);
    if (state === "signed-out" && !this.#waiting.has(person)) await this.#people.clear(person);
  }

  async code(person: string, code: string): Promise<RunnerCodeAnswer> {
    const waiting = this.#waiting.get(person);
    if (!waiting) return REFUSED;
    const { child, gone } = waiting;
    const half = new Promise<"half">((resolve) => {
      let said = "";
      const read = (chunk: Buffer) => {
        said = (said + chunk).slice(-2000);
        if (HALF.test(said)) resolve("half");
      };
      child.stderr.on("data", read);
      void gone.then(() => child.stderr.off("data", read));
    });
    const late = setTimeout(() => stop(child), ANSWERED_WITHIN);
    child.stdin.write(`${code}\n`);
    const answer = await Promise.race([gone, half]);
    clearTimeout(late);
    if (answer === "half") return { accepted: false, reason: "incomplete" };
    this.#people.forget(person);
    const status = await this.#people.status(person);
    return answer === 0 && status.state === "ready" ? { accepted: true, ...status } : REFUSED;
  }

  /** Whatever waits for a code waits no more. */
  async end(person: string): Promise<void> {
    const waiting = this.#waiting.get(person);
    if (!waiting) return;
    this.#waiting.delete(person);
    stop(waiting.child);
    await waiting.gone;
  }

  async endAll(): Promise<void> {
    await Promise.all([...this.#waiting.keys()].map((person) => this.end(person)));
  }
}

function stop({ pid }: ChildProcessWithoutNullStreams): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Gone already.
  }
}
