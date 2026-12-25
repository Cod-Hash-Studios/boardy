/**
 * What every script shares: the repository root, git, and child processes.
 *
 * A child started with its output shown dies with the script. Signals the
 * script receives go to the child's whole process group, and the script
 * exits once the child has. A child left running would hold memory and ports
 * with nobody to stop it, so scripts start such children only here.
 */

import { rmSync } from "node:fs";
import { resolve } from "node:path";

export const ROOT = resolve(import.meta.dir, "../..");

export function git(args: string[], cwd = ROOT): string {
  const ran = Bun.spawnSync(["git", ...args], { cwd });
  if (ran.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr.toString().trim()}`);
  return ran.stdout.toString();
}

export function gitOrNull(args: string[], cwd = ROOT): string | null {
  const ran = Bun.spawnSync(["git", ...args], { cwd });
  return ran.exitCode === 0 ? ran.stdout.toString() : null;
}

export interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

/** Returns code 127 when the executable is not found, as a shell does. */
export async function run(
  cmd: string[],
  options: { cwd?: string; env?: Record<string, string | undefined>; input?: string } = {},
): Promise<Ran> {
  try {
    const proc = Bun.spawn(cmd, {
      cwd: options.cwd,
      env: options.env,
      stdin: options.input === undefined ? "ignore" : new TextEncoder().encode(options.input),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return { code: await proc.exited, stdout, stderr };
  } catch {
    return { code: 127, stdout: "", stderr: `${cmd[0]} is not found` };
  }
}

/** Each forwarded signal with the exit code a process it ends returns. */
const FORWARDED = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
type Forwarded = keyof typeof FORWARDED;

const children = new Set<Bun.Subprocess>();
let received: Forwarded | null = null;

/** Does nothing once the child has ended, because its pid may be reused. */
function signalGroup(child: Bun.Subprocess, signal: NodeJS.Signals): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The group is gone.
  }
}

function forward(signal: Forwarded): void {
  received ??= signal;
  for (const child of children) signalGroup(child, signal);
}
const handlers = Object.fromEntries(
  Object.keys(FORWARDED).map((signal) => [signal, () => forward(signal as Forwarded)]),
) as Record<Forwarded, () => void>;
const stopAll = () => {
  for (const child of children) signalGroup(child, "SIGTERM");
};

/**
 * Starts a child the script's signals reach. They are listened to before it is there: one that came
 * in between would end the script and leave the child running, alone.
 */
function watched(starts: () => Bun.Subprocess): Bun.Subprocess {
  if (children.size === 0) {
    for (const signal of Object.keys(FORWARDED) as Forwarded[])
      process.on(signal, handlers[signal]);
    process.on("exit", stopAll);
  }
  try {
    const child = starts();
    children.add(child);
    return child;
  } catch (error) {
    settle();
    throw error;
  }
}

function unwatch(child: Bun.Subprocess): void {
  children.delete(child);
  settle();
}

function settle(): void {
  if (children.size > 0) return;
  for (const signal of Object.keys(FORWARDED) as Forwarded[]) process.off(signal, handlers[signal]);
  process.off("exit", stopAll);
  // The script was asked to end, so it ends now that its children have.
  if (received) process.exit(FORWARDED[received]);
}

const removals = new Set<string>();
const removeAll = () => {
  for (const path of removals) rmSync(path, { recursive: true, force: true });
};
const endIdle = Object.fromEntries(
  Object.entries(FORWARDED).map(([signal, code]) => [
    signal,
    () => {
      if (children.size === 0) process.exit(code);
    },
  ]),
) as Record<Forwarded, () => void>;

/**
 * Removes `path` however the script ends, but only after its children have
 * ended, so none still writes into it. SIGKILL runs nothing, so it is not covered.
 *
 * @public A script's scratch folder (the example's removal check, which a fork deletes with it).
 */
export function removedOnExit(path: string): { keep: () => void } {
  if (removals.size === 0) {
    process.on("exit", removeAll);
    for (const signal of Object.keys(FORWARDED) as Forwarded[]) process.on(signal, endIdle[signal]);
  }
  removals.add(path);
  return { keep: () => removals.delete(path) };
}

export interface Started {
  pid: number;
  exited: Promise<number>;
  kill: (signal?: NodeJS.Signals) => void;
}

export interface ShownOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** This script's own stdin when unset. */
  input?: string;
}

/**
 * How long a finished child's output is still read. A grandchild left in the
 * background, such as a server, may hold the pipe open forever.
 */
const DRAIN_MS = 1_000;

function relay(
  stream: ReadableStream<Uint8Array>,
  sink: { write: (chunk: Uint8Array) => unknown },
) {
  const decoder = new TextDecoder();
  const reader = stream.getReader();
  let text = "";
  const ended = (async () => {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      sink.write(chunk.value);
      text += decoder.decode(chunk.value, { stream: true });
    }
  })().catch(() => undefined);
  return {
    ended,
    text: () => text + decoder.decode(),
    stop: () => void reader.cancel().catch(() => undefined),
  };
}

/** With `kept`, the output is relayed as it comes and also handed to `kept` once the child ends. */
function start(cmd: string[], options: ShownOptions, kept?: (output: string) => void): Started {
  const child = watched(() =>
    Bun.spawn(cmd, {
      cwd: options.cwd ?? ROOT,
      env: options.env ?? process.env,
      stdin: options.input === undefined ? "inherit" : new TextEncoder().encode(options.input),
      stdout: kept ? "pipe" : "inherit",
      stderr: kept ? "pipe" : "inherit",
      // Its own process group, so a signal reaches every process it starts.
      detached: true,
    }),
  );
  const streams = kept
    ? [
        relay(child.stdout as ReadableStream<Uint8Array>, process.stdout),
        relay(child.stderr as ReadableStream<Uint8Array>, process.stderr),
      ]
    : [];
  return {
    pid: child.pid,
    exited: child.exited.then(async (code) => {
      if (kept) {
        let timer: Timer | undefined;
        const drained = new Promise<void>((done) => {
          timer = setTimeout(done, DRAIN_MS);
        });
        await Promise.race([Promise.all(streams.map(({ ended }) => ended)), drained]);
        clearTimeout(timer);
        for (const stream of streams) stream.stop();
        kept(streams.map((stream) => stream.text()).join(""));
      }
      unwatch(child);
      return code;
    }),
    kill: (signal = "SIGTERM") => signalGroup(child, signal),
  };
}

export const startInherit = (cmd: string[], options: ShownOptions = {}): Started =>
  start(cmd, options);

export const spawnInherit = (cmd: string[], options: ShownOptions = {}): Promise<number> =>
  start(cmd, options).exited;

export interface PushedRef {
  local: string;
  /** `null` for a ref new on the remote. */
  remote: string | null;
}

const NO_COMMIT = /^0+$/;

/** Reads the pre-push hook's stdin and leaves out deleted refs. */
export function parsePushInput(stdin: string): PushedRef[] {
  return stdin.split("\n").flatMap((line) => {
    const [, local = "", , remote = ""] = line.trim().split(/\s+/);
    if (local === "" || NO_COMMIT.test(local)) return [];
    return [{ local, remote: remote === "" || NO_COMMIT.test(remote) ? null : remote }];
  });
}

/**
 * For a ref new on the remote, the base is the last commit some remote
 * already has. `null` on a first push.
 */
export function pushBase(ref: PushedRef, run: typeof gitOrNull = gitOrNull): string | null {
  if (ref.remote && run(["cat-file", "-e", `${ref.remote}^{commit}`]) !== null) return ref.remote;
  const answer = run(["rev-list", "--boundary", ref.local, "--not", "--remotes"]);
  // Reading a failure as "nothing new" would let a guard pass while judging nothing.
  if (answer === null) throw new Error(`git could not list what a push of ${ref.local} sends`);
  const listed = answer.split("\n").filter(Boolean);
  const boundary = listed.find((line) => line.startsWith("-"));
  if (boundary) return boundary.slice(1);
  // Nothing listed: every commit is on a remote already, and nothing is new.
  return listed.length === 0 ? ref.local : null;
}

/** Run by hand without the hook's stdin, the branch is judged against `@{push}`. */
export function pushedRanges(
  stdin: string | null,
  run: typeof gitOrNull = gitOrNull,
): { base: string | null; local: string }[] {
  const refs = stdin ? parsePushInput(stdin) : [];
  if (refs.length > 0) return refs.map((ref) => ({ base: pushBase(ref, run), local: ref.local }));
  const head = run(["rev-parse", "HEAD"])?.trim() ?? "HEAD";
  const pushed = run(["rev-parse", "--verify", "-q", "@{push}"])?.trim();
  return [{ base: pushed || pushBase({ local: head, remote: null }, run), local: head }];
}

/** The flag `lefthook.yml` passes when the pre-push hook runs a guard. */
export const HOOK_FLAG = "--hook";

/**
 * Reads stdin only under `HOOK_FLAG`. Run by hand in an agent's shell or a CI
 * step, stdin may never close and the read would wait forever.
 */
export async function hookInput(args: string[] = Bun.argv.slice(2)): Promise<string | null> {
  if (!args.includes(HOOK_FLAG)) return null;
  return (await Bun.stdin.text()).trim() || null;
}

export const runTurbo = (args: string[], env: Record<string, string> = {}): Promise<number> =>
  spawnInherit([process.execPath, `${ROOT}/node_modules/.bin/turbo`, ...args], {
    env: { ...process.env, ...env },
  });
