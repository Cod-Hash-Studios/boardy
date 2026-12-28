import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CliError } from "./errors.ts";

/**
 * A link's secret: asked for at a hidden prompt or read
 * from `BOARDY_LIEN`, never an argument; kept in the person's configuration, never in the folder.
 */

export const SECRET_PATTERN = /^cb_[A-Za-z0-9_-]{43}$/;

const VARIABLE = "BOARDY_LIEN";

export const NO_TERMINAL =
  "No terminal to paste the link's secret in: run the command in a terminal, or pass it in BOARDY_LIEN.";

const MALFORMED =
  "This secret does not look like a Boardy link (cb_ followed by 43 characters): copy it again from the settings.";

export interface Terminal {
  input: NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown };
  output: NodeJS.WritableStream;
}

/** The secret, from `BOARDY_LIEN` (then removed, so no process the CLI starts inherits it) or typed hidden. */
export async function askSecret(
  env: NodeJS.ProcessEnv,
  terminal: Terminal,
  origin: string,
): Promise<string> {
  const given = env[VARIABLE];
  if (given !== undefined) {
    delete env[VARIABLE];
    return checked(given.trim());
  }
  const { input, output } = terminal;
  if (!input.isTTY || !input.setRawMode) throw new CliError(NO_TERMINAL);
  output.write(`Paste the link's secret for ${origin} (it is not shown): `);
  const setRawMode = input.setRawMode.bind(input);
  setRawMode(true);
  input.resume();
  try {
    const typed = await new Promise<string>((resolve, reject) => {
      let text = "";
      const onData = (chunk: Buffer | string) => {
        for (const char of chunk.toString()) {
          if (char === "\r" || char === "\n") {
            input.removeListener("data", onData);
            resolve(text);
            return;
          }
          if (char === "\u0003") {
            input.removeListener("data", onData);
            reject(new CliError("Cancelled."));
            return;
          }
          if (char === "\u007f" || char === "\b") text = text.slice(0, -1);
          else text += char;
        }
      };
      input.on("data", onData);
    });
    return checked(typed.trim());
  } finally {
    setRawMode(false);
    input.pause();
    output.write("\n");
  }
}

function checked(secret: string): string {
  if (!SECRET_PATTERN.test(secret)) throw new CliError(MALFORMED);
  return secret;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The app's origin a secret is sent to: `https`, or `http` on this machine alone. */
export function originOf(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new CliError(`“${input}” is not an address: give Boardy's, in https.`);
  }
  const local = url.protocol === "http:" && LOOPBACK.has(url.hostname);
  if (url.protocol !== "https:" && !local)
    throw new CliError(
      "The secret is sent over https alone (http on localhost only): give Boardy's address in https.",
    );
  return url.origin;
}

/** What names a link in the folder's state and the stored file: a hash, which gives back no secret. */
export function linkKeyOf(secret: string): string {
  return createHash("sha256").update(`boardy-link:${secret}`).digest("hex").slice(0, 32);
}

/** `$XDG_CONFIG_HOME/boardy`, `~/.config/boardy` on macOS and Linux, `%APPDATA%\boardy` on Windows. */
export function configDir(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string {
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "boardy");
  if (platform === "win32") return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "boardy");
  return join(home, ".config", "boardy");
}

type Kept = Record<string, Record<string, string>>;

/** `liens.json`: the secrets by origin, then by link, the folder 0700 and the file 0600, written by rename. */
export class SecretStore {
  readonly dir: string;
  readonly file: string;

  constructor(dir: string) {
    this.dir = dir;
    this.file = join(dir, "liens.json");
  }

  private async all(): Promise<Kept> {
    try {
      return JSON.parse(await readFile(this.file, "utf8")) as Kept;
    } catch {
      return {};
    }
  }

  private async save(kept: Kept): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await chmod(this.dir, 0o700);
    const next = `${this.file}.${process.pid}.tmp`;
    await writeFile(next, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 });
    await chmod(next, 0o600);
    await rename(next, this.file);
  }

  async read(origin: string, link: string): Promise<string | null> {
    return (await this.all())[origin]?.[link] ?? null;
  }

  /** Whether a link of this origin was opened from this machine, by `--api` the first time. */
  async knows(origin: string): Promise<boolean> {
    return Object.keys((await this.all())[origin] ?? {}).length > 0;
  }

  /** The one link kept for an origin, if there is exactly one. */
  async only(origin: string): Promise<{ link: string; secret: string } | null> {
    const links = Object.entries((await this.all())[origin] ?? {});
    const [one] = links;
    return links.length === 1 && one ? { link: one[0], secret: one[1] } : null;
  }

  async keep(origin: string, secret: string): Promise<string> {
    const kept = await this.all();
    const link = linkKeyOf(secret);
    kept[origin] = { ...kept[origin], [link]: secret };
    await this.save(kept);
    return link;
  }

  async forget(origin: string, link: string): Promise<void> {
    const kept = await this.all();
    const links = kept[origin];
    if (!links?.[link]) return;
    delete links[link];
    if (Object.keys(links).length === 0) delete kept[origin];
    await this.save(kept);
  }
}
