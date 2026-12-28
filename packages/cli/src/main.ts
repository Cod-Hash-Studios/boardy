#!/usr/bin/env node
import { homedir } from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type { ImageDTO } from "@app/types/modules/screens/dto";
import { UnansweredError } from "@app/utils/outbound";
import { Api } from "./api.ts";
import { ApiRefusal, CliError } from "./errors.ts";
import { classify, LOOK_DIR, readState, type State, writeAtomic } from "./folder.ts";
import { COMMAND } from "./instructions.ts";
import { faultOf, warningOf } from "./plan.ts";
import { askSecret, configDir, originOf, SecretStore, type Terminal } from "./secret.ts";
import { relier } from "./sync.ts";

/** `boardy relier <board> [folder]` and `boardy voir <screen>`. */

const USAGE = `boardy links a folder to a Boardy board: your agent writes its screens there.

  ${COMMAND} relier <board> [folder] --api <address>
      Links the folder (. by default, empty or already linked) to the board and keeps it up to date.
      The link's secret is asked for without being shown, or read from BOARDY_LIEN.

  ${COMMAND} voir <screen.html> [--taille petite|grande] [--dossier <folder>]
      Writes the screen's image (petite: small, grande: large) in .boardy/look/ for the agent to look at.`;

const SECRET_IN_ARGUMENTS =
  "The secret is never passed as an argument: it would stay in the shell's history. Paste it when boardy asks for it, or pass it in BOARDY_LIEN.";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Runs a command; answers its exit code. Every sentence goes through `print`. */
export async function run(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  terminal: Terminal,
  print: (line: string) => void,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<number> {
  if (argv.some((arg) => /cb_[A-Za-z0-9_-]{20,}/.test(arg))) {
    print(SECRET_IN_ARGUMENTS);
    return 2;
  }
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch {
    print(USAGE);
    return 2;
  }
  const [command, ...rest] = parsed.positionals;
  const store = new SecretStore(configDir(env, process.platform, homedir()));
  try {
    if (command === "relier" && rest[0]) {
      const board = UUID.exec(rest[0])?.[0];
      if (!board)
        throw new CliError(
          `“${rest[0]}” does not name a board: copy the command from the board's settings.`,
        );
      const dir = resolve(rest[1] ?? ".");
      const known = await readState(dir);
      const origin = parsed.values.api
        ? originOf(parsed.values.api)
        : await knownOrigin(known, store);
      const secret =
        (env.BOARDY_LIEN === undefined && known?.origin === origin
          ? await store.read(origin, known.link)
          : null) ?? (await askSecret(env, terminal, origin));
      const sync = await relier({ dir, origin, board, secret, store, print, wait });
      const stop = () => void sync.stop();
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      const message = await sync.done;
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
      return message ? 1 : 0;
    }
    if (command === "voir" && rest[0]) {
      const size = parsed.values.taille ?? "petite";
      if (size !== "petite" && size !== "grande")
        throw new CliError("The size is petite (640 px wide) or grande (1,280 px).");
      await look(resolve(parsed.values.dossier ?? "."), rest[0], size, env, terminal, store, print);
      return 0;
    }
    print(USAGE);
    return 2;
  } catch (error) {
    print(sentenceOf(error));
    return 1;
  }
}

/**
 * The address a folder says it is linked to, where a link was already opened from this machine: a
 * folder received from someone names any address, which would be sent the secret pasted next.
 */
async function knownOrigin(state: State | null, store: SecretStore): Promise<string> {
  const origin = state && originOf(state.origin);
  if (origin && (await store.knows(origin))) return origin;
  throw new CliError(
    origin
      ? `This folder says it is linked to ${origin}, where no link was opened from this machine. If that is your Boardy, run ${COMMAND} relier <board> again with --api ${origin}.`
      : "Give Boardy's address: --api https://… (it is in the command the settings show).",
  );
}

function parse(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    options: {
      api: { type: "string" },
      dossier: { type: "string" },
      taille: { type: "string" },
    },
  });
}

/** `voir`: the screen's image, drawn by the board, written where the agent opens it. */
async function look(
  dir: string,
  path: string,
  size: "petite" | "grande",
  env: NodeJS.ProcessEnv,
  terminal: Terminal,
  store: SecretStore,
  print: (line: string) => void,
): Promise<void> {
  const state = await readState(dir);
  if (!state) throw new CliError(`This folder is not linked: run ${COMMAND} relier <board> first.`);
  const classified = classify(path);
  if (!("kind" in classified) || classified.kind !== "screen")
    throw new CliError(`“${path}” is not a screen: give its name, like home.html.`);
  const origin = await knownOrigin(state, store);
  const secret =
    (env.BOARDY_LIEN === undefined ? await store.read(origin, state.link) : null) ??
    (await askSecret(env, terminal, origin));
  const api = new Api(origin, secret);
  const route = `/api/v1/boards/${state.boardId}/screens/${encodeURIComponent(path)}/image?size=${size === "grande" ? "large" : "small"}&wait=true`;
  let image: ImageDTO;
  try {
    image = await api.call<ImageDTO>("GET", route);
    // Drawn after each write: the board holds its answer until then, 20 seconds at most a call.
    for (let tries = 1; image.status !== "ready" && tries < 3; tries += 1) {
      image = await api.call<ImageDTO>("GET", route);
    }
  } catch (error) {
    if (error instanceof ApiRefusal && error.status === 404)
      throw new CliError(`No screen “${path}” on this board: check its name in PLAN.md.`);
    throw error;
  }
  if (!image.url)
    throw new CliError("This screen's image is not drawn yet: try again in a moment.");
  // Named by what the board says it is: a lossless WebP, or a PNG for an image not yet encoded again.
  const target = `${LOOK_DIR}/${path}.${size}.${image.mediaType === "image/png" ? "png" : "webp"}`;
  await writeAtomic(dir, target, await api.download(image.url));
  print(`Image written: ${target}. Open it to see the screen.`);
  // What the board could not draw whole: a page bound to its viewport, or past its height.
  for (const warning of image.warnings) print(`Warning: ${warningOf(warning)}`);
  for (const fault of image.faults) print(`To correct: ${faultOf(fault)}`);
}

function sentenceOf(error: unknown): string {
  if (error instanceof CliError) return error.message;
  if (error instanceof UnansweredError)
    return "Boardy does not answer: check the address given to --api and your connection.";
  if (error instanceof ApiRefusal) {
    if (error.status === 401)
      return "This link is refused (removed, or its secret badly copied): create a new link in the settings.";
    if (error.status === 403) return `The board refuses: ${error.message}`;
    return `The board answered ${error.status}: ${error.message}`;
  }
  return `Unexpected error: ${String(error)}`;
}

if (import.meta.main) {
  const terminal: Terminal = { input: process.stdin, output: process.stderr };
  const code = await run(process.argv.slice(2), process.env, terminal, (line) =>
    process.stdout.write(`${line}\n`),
  );
  process.exit(code);
}
