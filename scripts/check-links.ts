#!/usr/bin/env bun
/**
 * Refuses a Markdown link of a tracked document that leads nowhere: a file that does not exist, or a heading
 * its fragment names that the file lacks. lychee reads the links, offline, so no run needs the network.
 * Refuses too a document of `docs/` the code names once it is gone.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { git, gitOrNull, ROOT, run } from "@app/tooling/lib";
import { binary } from "@app/tooling/pinned-release";

/** Run from the folder the documents are named from, so a finding names its file as the repository does. */
export function linkCommand(lychee: string, documents: readonly string[], root: string): string[] {
  return [
    lychee,
    "--offline",
    "--include-fragments",
    "--no-progress",
    "--root-dir",
    root,
    "--",
    ...documents,
  ];
}

/** git still lists a document deleted from the working tree, and a new one only once it is added. */
export const trackedDocuments = (root = ROOT): string[] =>
  git(["ls-files", "-z", "-co", "--exclude-standard", "--", "*.md"], root)
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(root, path)));

/** lychee's own report on a failure: each broken link with its file, line and column. */
export async function checkLinks(
  root = ROOT,
  documents = trackedDocuments(root),
): Promise<{ ok: boolean; report: string }> {
  const ran = await run(linkCommand(binary("lychee"), documents, root), { cwd: root });
  return { ok: ran.code === 0, report: `${ran.stdout}${ran.stderr}`.trim() };
}

const CODE = ["apps", "packages", "scripts", ":!*.md"];

/** Each `file:line: docs/….md` of the code that names no file. */
export function lostDocuments(root = ROOT, code = CODE): string[] {
  const named = ["grep", "-nIoE", "--untracked", "docs/[[:alnum:]_./-]+\\.md", "--", ...code];
  return (gitOrNull(named, root) ?? "")
    .split("\n")
    .filter((line) => line !== "" && !existsSync(join(root, line.replace(/^.*:/, ""))));
}

async function main(): Promise<number> {
  const lost = lostDocuments();
  if (lost.length > 0) {
    console.error(`FAIL   the code names a document that is not there:\n${lost.join("\n")}`);
    console.error("       Name the one that says it now, or drop the reference.");
    return 1;
  }
  const documents = trackedDocuments();
  const { ok, report } = await checkLinks(ROOT, documents);
  if (ok) {
    console.log(
      `OK     every Markdown link of the ${documents.length} tracked documents leads somewhere`,
    );
    return 0;
  }
  console.error(`FAIL   a Markdown link leads nowhere:\n${report}`);
  console.error("       Point it at the file or the heading that holds what it names, or drop it.");
  return 1;
}

if (import.meta.main) process.exit(await main());
