/**
 * What a licence asks of who hands its code on: its own words, beside that code. A page's
 * JavaScript, the desktop app and the `boardy` command are each handed to people, with the
 * packages built into them.
 */

import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { Glob } from "bun";

interface Manifest {
  name: string;
  version: string;
  license?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

/** Asks for the code it is built into, forbids a use of it, or says nothing, which allows none. */
const REFUSED = /^(A?GPL|SSPL|BUSL|CC-BY-NC|UNLICENSED|undefined)/i;

const refused = (license: string) =>
  license
    .replace(/[()]/g, "")
    .split(/ OR /i)
    .every((choice) => choice.split(/ AND /i).some((one) => REFUSED.test(one)));

const manifestOf = (folder: string): Manifest =>
  JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));

/** Where `name` is read from `folder`, as Node looks for it. */
function installed(folder: string, name: string): string | null {
  for (let at = folder; ; at = dirname(at)) {
    const found = join(at, "node_modules", name);
    if (existsSync(join(found, "package.json"))) return realpathSync(found);
    if (at === dirname(at)) return null;
  }
}

/** The words of a package's licence, and its notice, which Apache's asks to hand on too. */
const wordsOf = (folder: string) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((file) => file.isFile() && /^(licen[cs]e|copying|notice)(\W|$)/i.test(file.name))
    .map((file) => file.name)
    .sort()
    .map((name) => readFileSync(join(folder, name), "utf8").trim());

/**
 * The notices of the packages the workspaces at `folders` ship, and of the files they keep a copy
 * of (each `LICENSE` of their `src`: the fonts). Throws on a licence the product cannot be published
 * with.
 */
export function noticesOf(folders: readonly string[]): string {
  const seen = new Set<string>();
  const packages = new Map<string, string[]>();
  const walk = (folder: string) => {
    if (seen.has(folder)) return;
    seen.add(folder);
    const { name, version, license, dependencies, optionalDependencies } = manifestOf(folder);
    // The product's own, and each app itself.
    if (!name?.startsWith("@app/") && !folders.includes(folder)) {
      if (refused(String(license)))
        throw new Error(`${name} ${version} cannot be shipped: its licence is ${license}`);
      packages.set(`${name} ${version} (${license})`, wordsOf(folder));
    }
    for (const one of Object.keys({ ...dependencies, ...optionalDependencies })) {
      const at = installed(folder, one);
      // Another system's, which this one did not install.
      if (at) walk(at);
      else if (!optionalDependencies?.[one]) throw new Error(`${one} is not installed`);
    }
  };
  for (const folder of folders) walk(folder);
  const kept = folders.flatMap((folder) =>
    [...new Glob("src/**/LICENSE").scanSync(folder)].sort().map((path) => join(folder, path)),
  );
  return [
    ...new Set(kept.map((path) => readFileSync(path, "utf8").trim())),
    ...[...packages].sort(([a], [b]) => (a < b ? -1 : 1)).map((one) => one.flat().join("\n\n")),
  ]
    .join(`\n\n${"-".repeat(80)}\n\n`)
    .concat("\n");
}
