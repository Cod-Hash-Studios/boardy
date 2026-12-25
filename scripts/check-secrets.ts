/**
 * Refuses a push whose commits hold a secret, since a key pushed is leaked whatever commit removes it later.
 * It scans every commit sent, not the working tree, which holds `.env` and caches that are never pushed.
 * Without gitleaks it fails, since a hook that skipped itself would let the push through unscanned.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hookInput, pushedRanges, ROOT, run as runCaptured } from "@app/tooling/lib";
import { binary } from "@app/tooling/pinned-release";

export interface Finding {
  RuleID: string;
  File: string;
  StartLine: number;
  Commit?: string;
}

/** Run from the checkout, so a finding names its file as the repository does. */
export function scanCommand(gitleaks: string, range: string, reportDir: string): string[] {
  return [
    gitleaks,
    "git",
    ".",
    `--log-opts=${range}`,
    "--config",
    ".gitleaks.toml",
    "--redact",
    "--no-banner",
    "--exit-code",
    "1",
    "--report-format",
    "json",
    "--report-path",
    join(reportDir, "report.json"),
  ];
}

/** One line per finding, with no part of the secret in it. */
export function describeFindings(findings: Finding[]): string[] {
  return findings.map(
    (f) => `${f.File}:${f.StartLine}  ${f.RuleID}${f.Commit ? `  ${f.Commit.slice(0, 12)}` : ""}`,
  );
}

export const logRange = ({ base, local }: { base: string | null; local: string }): string =>
  base ? `${base}..${local}` : local;

const run = (cmd: string[], cwd?: string) => runCaptured(cmd, { cwd });

async function main(): Promise<number> {
  // With nothing to push, no gitleaks is needed.
  const ranges = pushedRanges(await hookInput()).filter(({ base, local }) => base !== local);
  if (ranges.length === 0) {
    console.log("OK     no commit to push: nothing to scan");
    return 0;
  }
  let gitleaks: string;
  try {
    gitleaks = binary("gitleaks");
  } catch (error) {
    console.error(
      `FAIL   the secret scan needs gitleaks: ${error instanceof Error ? error.message : error}`,
    );
    return 1;
  }
  const work = await mkdtemp(join(tmpdir(), "check-secrets-"));
  try {
    const findings: Finding[] = [];
    for (const range of ranges) {
      const reportDir = await mkdtemp(join(work, "report-"));
      const scan = await run(scanCommand(gitleaks, logRange(range), reportDir), ROOT);
      if (scan.code === 0) continue;
      const found = (await Bun.file(join(reportDir, "report.json"))
        .json()
        .catch(() => null)) as Finding[] | null;
      if (scan.code !== 1 || !found) {
        console.error(`FAIL   gitleaks did not run: ${scan.stderr.trim()}`);
        return 1;
      }
      findings.push(...found);
    }
    const scanned = ranges.map(logRange).join(", ");
    if (findings.length === 0) {
      console.log(`OK     no secret in the commits pushed (${scanned})`);
      return 0;
    }
    console.error(`FAIL   gitleaks reads ${findings.length} secret(s) in the commits pushed:`);
    for (const line of describeFindings(findings)) console.error(`         ${line}`);
    console.error(
      '       A made-up value of a test or a document is allowed in .gitleaks.toml as the whole secret, anchored (^…$, regexTarget "secret"), never by its path.',
    );
    return 1;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (import.meta.main) process.exit(await main());
