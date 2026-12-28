import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import pinned from "./pinned.json";

/**
 * Claude Code as Anthropic publishes it, one version, never modified: its sums are those of the
 * release's own manifest (`https://downloads.claude.ai/claude-code-releases/<version>/manifest.json`).
 */

const SUMS: Readonly<Record<string, string>> = pinned.sums;
const PLATFORM = `${process.platform}-${process.arch}`;

export const PINNED = {
  version: pinned.version,
  sum: SUMS[PLATFORM],
  address: `https://downloads.claude.ai/claude-code-releases/${pinned.version}/${PLATFORM}/claude`,
};

/** Whether the file is the one pinned, byte for byte. */
export async function isPinned(file: string, sum: string | undefined): Promise<boolean> {
  if (!sum) return false;
  const hash = createHash("sha256");
  try {
    for await (const chunk of createReadStream(file)) hash.update(chunk);
  } catch {
    return false;
  }
  return hash.digest("hex") === sum;
}
