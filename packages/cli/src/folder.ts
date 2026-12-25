import {
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { hostname } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { CliError } from "./errors.ts";
import { AGENTS_MD, CLAUDE_MD, GUIDE_MD } from "./instructions.ts";

/** The synced folder's rules. */

export const STATE_DIR = ".boardy";
export const CONFLICTS_DIR = `${STATE_DIR}/conflits`;
export const LOOK_DIR = `${STATE_DIR}/look`;
/** The parts and the sheet as last known on the board: what a version written here was made from. */
export const BASES_DIR = `${STATE_DIR}/bases`;

/** The CLI's own files: rewritten by it, never sent. */
const OWN_FILES = new Set(["AGENTS.md", "CLAUDE.md", "PLAN.md"]);

/** An asset's type by its name's end, and the names below: the API's (`@app/types/modules/screens`), copied since Node loads none of it; a test compares them. */
export const ASSET_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  glb: "model/gltf-binary",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};
const ENDS = Object.keys(ASSET_TYPES);

export const PATTERNS = {
  screen: /^[a-z0-9][a-z0-9._-]{0,120}\.html$/,
  part: /^[a-z0-9][a-z0-9_-]{0,60}\.html$/,
  asset: new RegExp(`^[a-z0-9][a-z0-9_-]{0,100}\\.(${ENDS.join("|")})$`),
} as const;

export type FileKind = "screen" | "part" | "variables" | "asset";

export type Classified = { kind: FileKind; name: string } | { ignored: true } | { refused: string };

const TEMPORARY = /(?:\.swp|\.swx|~|\.tmp)$|(?:^|\/)\.#/;

/** What a path of the folder is, relative and with `/`: a file to send, one to ignore, or a name refused. */
export function classify(path: string): Classified {
  const parts = path.split("/");
  const base = parts.at(-1) ?? "";
  if (parts[0] === STATE_DIR || OWN_FILES.has(path)) return { ignored: true };
  if (TEMPORARY.test(path) || parts.some((part) => part.startsWith("."))) return { ignored: true };
  const named = (pattern: RegExp, kind: FileKind): Classified =>
    pattern.test(base) && !base.includes("..")
      ? { kind, name: base }
      : { refused: refusedName(kind) };
  if (parts.length === 1) {
    if (path === "variables.css") return { kind: "variables", name: path };
    return named(PATTERNS.screen, "screen");
  }
  if (parts.length === 2 && parts[0] === "parts") return named(PATTERNS.part, "part");
  if (parts.length === 2 && parts[0] === "assets") return named(PATTERNS.asset, "asset");
  // Sent at each save, a file of drawings would draw again whatever was reworded in it (AGT-16).
  if (parts[0] === "drawings")
    return {
      refused:
        "Les dessins ne partent pas d'ici, où chaque retouche les ajouterait de nouveau : envoie leur fichier par l'outil `upload` du connecteur.",
    };
  return {
    refused:
      "Ce chemin n'est pas envoyé : un écran à la racine, une partie dans parts/, une image dans assets/.",
  };
}

function refusedName(kind: FileKind): string {
  if (kind === "part")
    return "Nom de partie refusé : minuscules, chiffres, _ ou -, comme parts/nav.html.";
  if (kind === "asset")
    return `Nom de fichier refusé : minuscules, chiffres, _ ou -, finissant par ${ENDS.join(", ")}.`;
  return "Nom d'écran refusé : minuscules, chiffres, ., _ ou -, finissant par .html, comme accueil.html.";
}

/** What `.boardy/state.json` keeps: never the secret, each file's last known hash. */
export interface State {
  origin: string;
  boardId: string;
  projectId: string;
  /** `linkKeyOf(secret)`: names the stored secret, gives back nothing of it. */
  link: string;
  files: Record<string, string>;
}

const statePath = (dir: string) => join(dir, STATE_DIR, "state.json");

export async function readState(dir: string): Promise<State | null> {
  try {
    return JSON.parse(await readFile(statePath(dir), "utf8")) as State;
  } catch {
    return null;
  }
}

export async function writeState(dir: string, state: State): Promise<void> {
  await writeAtomic(dir, `${STATE_DIR}/state.json`, `${JSON.stringify(state, null, 2)}\n`);
}

export const NOT_EMPTY =
  "Ce dossier contient déjà des fichiers : choisis un dossier vide, ou celui d'un lien existant.";

/**
 * The folder to link: made if missing, taken if empty or already a link's; a folder holding other
 * files is refused, so a project's working tree is never filled with screens nor watched.
 */
export async function openFolder(dir: string): Promise<State | null> {
  await mkdir(dir, { recursive: true });
  const state = await readState(dir);
  if (state) return state;
  const held = (await readdir(dir)).filter((name) => name !== ".DS_Store");
  if (held.length > 0) throw new CliError(NOT_EMPTY);
  return null;
}

export async function writeInstructions(dir: string): Promise<void> {
  await writeAtomic(dir, "AGENTS.md", AGENTS_MD);
  await writeAtomic(dir, "CLAUDE.md", CLAUDE_MD);
  await writeAtomic(dir, `${STATE_DIR}/guide.md`, GUIDE_MD);
}

/**
 * Where a path of the folder is on the disk, its folder made. One that leads out of it is refused,
 * by its dots or by a link put in the place of one of its folders: the board, and the state a
 * folder came with, are written by others.
 */
async function placeIn(dir: string, path: string): Promise<string> {
  const target = resolve(dir, path);
  const outside = () => new CliError(`« ${path} » mène hors du dossier relié : rien n'est touché.`);
  if (!target.startsWith(`${resolve(dir)}${sep}`)) throw outside();
  await mkdir(dirname(target), { recursive: true });
  const [root, holder] = await Promise.all([realpath(dir), realpath(dirname(target))]);
  if (holder !== root && !holder.startsWith(`${root}${sep}`)) throw outside();
  return join(holder, basename(target));
}

/** A file of the folder taken away, with what the board no longer holds. */
export async function removeFile(dir: string, path: string): Promise<void> {
  const target = await placeIn(dir, path);
  await unlink(target).catch(() => {});
}

/** Written beside, then renamed in place: a reader, the watcher included, never sees half a file. */
export async function writeAtomic(
  dir: string,
  path: string,
  data: string | Uint8Array,
): Promise<void> {
  const target = await placeIn(dir, path);
  const next = join(dir, STATE_DIR, `.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  await mkdir(dirname(next), { recursive: true });
  await writeFile(next, data);
  await rename(next, target);
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** `.boardy/lock`: one CLI per folder. A lock of a process gone, on this machine, is taken. */
export async function takeLock(dir: string): Promise<() => Promise<void>> {
  const path = join(dir, STATE_DIR, "lock");
  await mkdir(dirname(path), { recursive: true });
  const mine = JSON.stringify({ pid: process.pid, host: hostname() });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(path, "wx");
      await handle.writeFile(mine);
      await handle.close();
      return async () => {
        await unlink(path).catch(() => {});
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const held = JSON.parse(await readFile(path, "utf8").catch(() => "{}")) as {
        pid?: number;
        host?: string;
      };
      const stale = held.host === hostname() && typeof held.pid === "number" && !alive(held.pid);
      if (!stale)
        throw new CliError(
          `Un autre boardy relie déjà ce dossier (processus ${held.pid ?? "?"} sur ${held.host ?? "?"}) : arrête-le d'abord.`,
        );
      await unlink(path).catch(() => {});
    }
  }
  throw new CliError("Le verrou de ce dossier n'a pas pu être pris : relance la commande.");
}
