import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { LocalAgent } from "@app/types/modules/agents/local";
import { SECOND } from "@app/utils/time";
import { z } from "zod";
import type { Held } from "./runs";
import { codexFault, type Reader } from "./steps";

/** A program started for one run, in a group of its own, and stopped with whatever it started. */

/** How long a program told to stop has to do it. */
const GRACE = 3 * SECOND;
const alive = new Set<number>();

/** The whole group: a program may have started others. */
function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // Gone already.
  }
}

/** Every one of them at once, as the process that started them quits, which waits for nothing. */
export function killPrograms(): void {
  for (const pid of alive) signalGroup(pid, "SIGKILL");
}

export interface Launched {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /** Its standard input, whole: any program reads another's arguments. */
  readonly words: string;
  readonly read: Reader;
}

/** Whether it runs. Its lines are said as they come; `ended` is called once it is gone. */
export async function runProgram(
  { file, args, cwd, env, words, read }: Launched,
  { step, signal }: Pick<Held<string>, "step" | "signal">,
  ended: () => void = () => {},
): Promise<boolean> {
  // A group of its own, stopped whole.
  const child = spawn(file, args, { cwd, env, detached: true });
  const started = await new Promise<boolean>((resolve) => {
    child.once("spawn", () => resolve(true));
    child.once("error", () => resolve(false));
  });
  const { pid } = child;
  if (!started || pid === undefined) {
    ended();
    return false;
  }
  alive.add(pid);
  const stop = () => {
    signalGroup(pid, "SIGTERM");
    setTimeout(() => {
      if (alive.has(pid)) signalGroup(pid, "SIGKILL");
    }, GRACE);
  };
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop);

  // A program that ends before it has read its words closes the pipe, which is no fault of ours.
  child.stdin.on("error", () => {});
  child.stdin.end(words);
  let complaint = "";
  child.stderr.on("data", (chunk) => {
    complaint = (complaint + chunk).slice(-4000);
  });
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    for (const one of read(line)) step(one);
  });
  const closed = new Promise((resolve) => lines.once("close", resolve));
  child.once("exit", () => {
    // What it started and left behind goes with it.
    signalGroup(pid, "SIGKILL");
    alive.delete(pid);
    signal.removeEventListener("abort", stop);
    ended();
    // Its last lines first. A program that ended without a word on it says why on its error output.
    void closed.then(() => step({ kind: "ended", fault: codexFault(complaint) }));
  });
  return true;
}

export type Status = Pick<LocalAgent, "state" | "plan">;

/** Installed, and silent on the rest: a run says what is wrong, if anything is. */
const UNSAID: Status = { state: "ready", plan: null };

const claudeStatusSchema = z.object({
  loggedIn: z.boolean(),
  subscriptionType: z
    .string()
    .regex(/^[\w .-]{1,40}$/)
    .nullish()
    .catch(null),
});

/** `claude auth status --json`, of which the address and the organization are never read. */
export function readClaudeStatus(printed: string): Status {
  let said: unknown;
  try {
    said = JSON.parse(printed);
  } catch {
    return UNSAID;
  }
  const status = claudeStatusSchema.safeParse(said);
  if (!status.success) return UNSAID;
  if (!status.data.loggedIn) return { state: "signed-out", plan: null };
  return { state: "ready", plan: status.data.subscriptionType ?? null };
}
