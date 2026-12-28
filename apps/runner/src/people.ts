import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readClaudeStatus } from "@app/agents/program";
import type { HostedAgentDTO } from "@app/types/modules/hosted/dto";
import { MINUTE, SECOND } from "@app/utils/time";
import { type Walls, walled } from "./confine";
import { Places } from "./places";

const OUT: HostedAgentDTO = { state: "signed-out", plan: null };
const KEPT_FOR = MINUTE;
/** The short commands, each a whole program in memory for a second: few at a time. */
const SHORT_AT_ONCE = 2;

export interface Command {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

/** One folder a person, named by their fingerprint: the program's own files, which no code of ours opens. */
export class People {
  readonly #data: string;
  readonly #program: string;
  readonly #short = new Places(SHORT_AT_ONCE);
  readonly #known = new Map<string, { at: number; status: Promise<HostedAgentDTO> }>();

  constructor(data: string, program: string) {
    this.#data = data;
    this.#program = program;
  }

  #folder(person: string): string {
    return join(this.#data, "people", person);
  }

  has(person: string): Promise<boolean> {
    return stat(this.#folder(person)).then(
      () => true,
      () => false,
    );
  }

  async make(person: string): Promise<void> {
    for (const part of ["claude", "work", "tmp"])
      await mkdir(join(this.#folder(person), part), { recursive: true, mode: 0o700 });
  }

  #behind(walls: Walls, program: string, args: readonly string[]): Command {
    const { folder } = walls;
    const { file, before } = walled(walls, this.#data);
    return {
      file,
      args: [...before, program, ...args],
      cwd: join(folder, "work"),
      // Nothing of ours: neither the token, nor what the machine holds.
      env: {
        PATH: "/usr/local/bin:/usr/bin:/bin",
        LANG: "C.UTF-8",
        HOME: folder,
        TMPDIR: join(folder, "tmp"),
        CLAUDE_CONFIG_DIR: join(folder, "claude"),
        DISABLE_AUTOUPDATER: "1",
      },
    };
  }

  /** The program with a person's folder, and no other's. */
  command(person: string, args: readonly string[]): Command {
    const walls = { program: this.#program, folder: this.#folder(person) };
    return this.#behind(walls, this.#program, args);
  }

  async #printed({ file, args, cwd, env }: Command): Promise<string | null> {
    const leave = await this.#short.take();
    try {
      return await new Promise((resolve) => {
        const child = execFile(
          file,
          args,
          { cwd, env, timeout: 15 * SECOND, killSignal: "SIGKILL" },
          (error, stdout) => resolve(stdout || !error ? stdout : null),
        );
        child.stdin?.end();
      });
    } finally {
      leave?.();
    }
  }

  /** Whether they are signed in, asked of the program itself and kept a minute. */
  status(person: string): Promise<HostedAgentDTO> {
    const last = this.#known.get(person);
    if (last && Date.now() - last.at < KEPT_FOR) return last.status;
    const status = this.#ask(person);
    this.#known.set(person, { at: Date.now(), status });
    return status;
  }

  async #ask(person: string): Promise<HostedAgentDTO> {
    if (!(await this.has(person))) return OUT;
    const printed = await this.#printed(this.command(person, ["auth", "status", "--json"]));
    // Silent, it is asked again rather than believed.
    if (printed === null) {
      this.forget(person);
      return OUT;
    }
    const { state, plan } = readClaudeStatus(printed);
    return state === "ready" ? { state, plan } : OUT;
  }

  /** Something changed: the next look asks the program. */
  forget(person: string): void {
    this.#known.delete(person);
  }

  /** Signed out by the program, which withdraws what its provider gave it, then the folder goes whole. */
  async erase(person: string): Promise<void> {
    if (await this.has(person)) {
      await this.#printed(this.command(person, ["auth", "logout"]));
      await this.clear(person);
    }
    this.forget(person);
  }

  /** The folder alone, of a sign-in that led nowhere. */
  async clear(person: string): Promise<void> {
    await rm(this.#folder(person), { recursive: true, force: true, maxRetries: 3 });
    this.forget(person);
  }

  /** Tries the walls: a program reads its own folder, and neither another's nor the data's. */
  async isWalled(): Promise<boolean> {
    await mkdir(join(this.#data, "people"), { recursive: true, mode: 0o700 });
    const [own, other] = await Promise.all(
      ["own", "other"].map(() => mkdtemp(join(this.#data, "people", ".walls-"))),
    );
    if (!own || !other) return false;
    try {
      await mkdir(join(own, "work"));
      for (const folder of [own, other]) await writeFile(join(folder, "word"), "read");
      const cat = (path: string) =>
        this.#printed(this.#behind({ program: this.#program, folder: own }, "/bin/cat", [path]));
      return (await cat(join(own, "word"))) === "read" && (await cat(join(other, "word"))) === null;
    } finally {
      for (const folder of [own, other]) await rm(folder, { recursive: true, force: true });
    }
  }

  /** What a stop cut short left: the folders the walls were tried with. */
  async sweep(): Promise<void> {
    const people = join(this.#data, "people");
    for (const name of await readdir(people).catch((): string[] => []))
      if (name.startsWith(".walls-"))
        await rm(join(people, name), { recursive: true, force: true });
  }
}
