import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, rmSync } from "node:fs";
import { access, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { LocalAgent, LocalRunFault } from "@app/types/modules/agents/local";
import { SECOND } from "@app/utils/time";
import { AGENTS_FOLDER, ORIGIN } from "../config";
import {
  CLAUDE_ENVIRONMENT,
  claudeArguments,
  codexArguments,
  type Launch,
  LINK_VARIABLE,
} from "./arguments";
import {
  environmentOf,
  foldersOfShell,
  insideApps,
  knownFolders,
  type Program,
  readClaudeStatus,
  readCodexStatus,
} from "./find";
import type { Held } from "./runs";
import { claudeReader, codexFault, readCodex } from "./steps";
import {
  answered,
  claudeAsks,
  claudeFile,
  isFar,
  readClaudeTools,
  readCodexTools,
  type Tool,
} from "./tools";

/** The two programs of the person's own machine: found, asked who they are, started. */

const STATUS = {
  claude: { args: ["auth", "status", "--json"], read: readClaudeStatus },
  codex: { args: ["login", "status"], read: readCodexStatus },
} as const;

/** What a program printed, whatever its exit; empty when it took too long or never ran. */
function printed(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeout: number,
  cwd?: string,
): Promise<string> {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { env, timeout, cwd, killSignal: "SIGKILL" },
      // Codex says its status on its error output.
      (_error, stdout, stderr) => resolve(stdout.trim() ? stdout : stderr),
    );
    child.stdin?.end();
  });
}

const runs = async (file: string) => {
  const usable = await access(file, constants.X_OK).then(
    () => stat(file),
    () => null,
  );
  return usable?.isFile() ?? false;
};

let shellFolders: Promise<string[]> | undefined;

/** Asked once, since it runs the person's own shell scripts. */
function foldersOfTerminal(): Promise<string[]> {
  shellFolders ??= printed(
    process.env.SHELL ?? "/bin/zsh",
    ["-ilc", "/usr/bin/env"],
    process.env,
    4 * SECOND,
  ).then(foldersOfShell);
  return shellFolders;
}

async function find(program: Program): Promise<string | null> {
  // Windows and its own ways to stop a program come with its app.
  if (process.platform === "win32") return null;
  const firstOf = async (files: readonly string[]) => {
    for (const file of files) if (await runs(file)) return file;
    return null;
  };
  const inside = (folders: readonly string[]) => folders.map((folder) => join(folder, program));
  if (AGENTS_FOLDER) return firstOf(inside([AGENTS_FOLDER]));
  const home = homedir();
  const versions = await readdir(join(home, ".nvm/versions/node")).catch(() => []);
  return (
    (await firstOf([...inside(knownFolders(home, versions)), ...insideApps(program, home)])) ??
    (await firstOf(inside(await foldersOfTerminal())))
  );
}

/**
 * A script finds `node` beside itself, or where the terminal would. Without USER, Claude Code does
 * not find its own sign-in in the keychain, and says it is signed out.
 */
const environment = (file: string) =>
  environmentOf({ USER: userInfo().username, ...process.env }, [
    dirname(file),
    ...(AGENTS_FOLDER ? [] : knownFolders(homedir(), [])),
  ]);

type Found = Pick<LocalAgent, "state" | "plan"> & { readonly file: string | null };

const KEPT_FOR = 5 * SECOND;
const looked = new Map<Program, { at: number; found: Promise<Found> }>();

/** Where a program is and who it is signed in as, kept a few seconds. */
export function look(program: Program): Promise<Found> {
  const last = looked.get(program);
  if (last && Date.now() - last.at < KEPT_FOR) return last.found;
  const found = find(program).then(async (file): Promise<Found> => {
    if (!file) return { file, state: "missing", plan: null };
    const { args, read } = STATUS[program];
    return { file, ...read(await printed(file, args, environment(file), 8 * SECOND)) };
  });
  looked.set(program, { at: Date.now(), found });
  return found;
}

/** The files of tools in use: they hold what the person's own file does. */
const written = new Set<string>();

/** Long enough for a server far away to say whether it wants a sign-in. */
const LISTED_WITHIN = 15 * SECOND;

/** A file of tools for one use, read by the program alone, and what removes it. */
async function toolsFile(folder: string, tools: readonly Tool[]) {
  const path = `${folder}-${randomUUID()}.json`;
  written.add(path);
  await writeFile(path, claudeFile(tools), { mode: 0o600, flag: "wx" });
  return {
    path,
    forget: () => {
      written.delete(path);
      void rm(path, { force: true });
    },
  };
}

/** Those an app cut short left behind, removed as the next one starts. */
export async function sweepTools(folder: string): Promise<void> {
  const left = (await readdir(dirname(folder)).catch(() => [])).filter(
    (name) => name.startsWith(`${basename(folder)}-`) && name.endsWith(".json"),
  );
  await Promise.all(left.map((name) => rm(join(dirname(folder), name), { force: true })));
}

/**
 * The tools the person gave a program, asked of it from the app's own empty folder; with `isAsked`,
 * whether those far away answer, which takes some seconds.
 */
export async function toolsOf(program: Program, folder: string, isAsked: boolean): Promise<Tool[]> {
  const { file } = await look(program);
  if (!file) return [];
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const ask = (args: readonly string[]) =>
    printed(file, args, environment(file), LISTED_WITHIN, folder);
  if (program === "codex")
    return readCodexTools(await ask(["mcp", "list", "--json"]), process.env, ORIGIN);
  const at = join(process.env.CLAUDE_CONFIG_DIR ?? homedir(), ".claude.json");
  const config: unknown = await readFile(at, "utf8")
    .then(JSON.parse)
    .catch(() => null);
  const tools = readClaudeTools(config, ORIGIN);
  const far = tools.filter(isFar);
  if (!isAsked || far.length === 0) return tools;
  const asked = await toolsFile(folder, far);
  return answered(tools, await ask(claudeAsks(asked.path)).finally(asked.forget));
}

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

/** As the app quits, which waits for nothing. */
export function killPrograms(): void {
  for (const pid of alive) signalGroup(pid, "SIGKILL");
  for (const file of written) rmSync(file, { force: true });
}

export interface Drawing extends Omit<Launch, "session"> {
  readonly file: string;
  readonly secret: string;
  readonly words: string;
  /** An empty folder of the app's own, always the same: a session is found again by it. */
  readonly folder: string;
}

/** Starts a program on its words. Answers once it runs. */
export async function draw(
  program: Program,
  { file, secret, words, folder, ...asked }: Drawing,
  { session, step, signal }: Held,
): Promise<LocalRunFault | null> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const launch: Launch = { ...asked, session: typeof session === "string" ? session : null };
  const claude = program === "claude";
  const { tools = [] } = asked;
  if (signal.aborted) return null;
  const given = claude && tools.length > 0 ? await toolsFile(folder, tools) : null;
  const child = spawn(
    file,
    claude ? claudeArguments(launch, given?.path) : codexArguments(launch, folder),
    {
      cwd: folder,
      env: {
        ...environment(file),
        ...(claude ? CLAUDE_ENVIRONMENT : {}),
        ...Object.assign({}, ...tools.map(({ codex }) => codex?.env)),
        [LINK_VARIABLE]: secret,
      },
      // A group of its own, stopped whole.
      detached: true,
    },
  );
  const started = await new Promise<boolean>((resolve) => {
    child.once("spawn", () => resolve(true));
    child.once("error", () => resolve(false));
  });
  const { pid } = child;
  if (!started || pid === undefined) {
    given?.forget();
    return "missing";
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
  const read = claude ? claudeReader(tools.map(({ name }) => name)) : readCodex;
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    for (const one of read(line)) step(one);
  });
  const closed = new Promise((resolve) => lines.once("close", resolve));
  child.once("exit", () => {
    alive.delete(pid);
    given?.forget();
    // Its last lines first. A program that ended without a word on it says why on its error output.
    void closed.then(() => step({ kind: "ended", fault: codexFault(complaint) }));
  });
  return null;
}
