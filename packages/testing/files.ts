import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "@app/tooling/lib";
import { Glob } from "bun";

/**
 * How every test finds the files it judges. A scan that matches nothing
 * passes every check that reads it, so `filesIn()` throws on zero matches
 * unless the caller allows it.
 */

export const read = (path: string) => Bun.file(`${ROOT}/${path}`).text();

/** A fork without a native app deletes this folder. */
export const MOBILE_APP = "apps/mobile";

/** Facts about the native app run only under `describe.if(MOBILE)`, so they never pass on nothing. */
export const MOBILE = existsSync(`${ROOT}/${MOBILE_APP}/package.json`);

/** Removed, whatever it holds, as the scope that holds it ends: `await using dir = …`. */
export interface ScratchDirectory extends AsyncDisposable {
  /** Resolved: macOS keeps `tmpdir()` behind a link, and git reports resolved paths. */
  readonly path: string;
}

export async function scratchDirectory(prefix: string): Promise<ScratchDirectory> {
  const path = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  return { path, [Symbol.asyncDispose]: () => rm(path, { recursive: true, force: true }) };
}

/** On Bun 1.4, `{apps/api,apps/web}/**` silently matches nothing. */
const SLASH_IN_BRACES = /\{[^}]*\/[^}]*\}/;

export interface FilesInOptions {
  /** For files a fork may not have yet. */
  allowEmpty?: boolean;
  /** Absolute. The repository by default. */
  cwd?: string;
}

/**
 * Lists files through git where it can. Walking the disk would read other
 * worktrees and build output that change mid-walk, and Bun's glob then throws
 * ENOENT at random.
 */
async function candidates(cwd: string): Promise<string[]> {
  const ignored = Bun.spawnSync(["git", "check-ignore", "-q", cwd], { cwd: ROOT }).exitCode === 0;
  const listed = ignored
    ? null
    : Bun.spawnSync(["git", "ls-files", "-z", "-co", "--exclude-standard"], { cwd });
  if (listed?.exitCode === 0)
    return (
      listed.stdout
        .toString()
        .split("\0")
        // A worktree under `.claude/worktrees/` is another checkout.
        .filter((path) => path !== "" && !path.startsWith(".claude/worktrees/"))
    );
  return Array.fromAsync(new Glob("**").scan({ cwd, onlyFiles: true, dot: true }));
}

export async function filesIn(pattern: string, options: FilesInOptions = {}): Promise<string[]> {
  if (SLASH_IN_BRACES.test(pattern))
    throw new Error(
      `the pattern ${pattern} holds a slash inside a brace group, which Bun's glob matches to nothing: write one pattern per directory`,
    );
  const glob = new Glob(pattern);
  const cwd = options.cwd ?? ROOT;
  const found: string[] = [];
  // git still lists a file deleted from the working tree.
  for (const file of await candidates(cwd))
    if (glob.match(file) && (await Bun.file(`${cwd}/${file}`).exists())) found.push(file);
  if (found.length === 0 && options.allowEmpty !== true)
    throw new Error(
      `the pattern ${pattern} matches no file: a check reading it would pass on nothing. Fix the pattern, or pass { allowEmpty: true } where no file is a legitimate answer`,
    );
  return found.sort();
}
