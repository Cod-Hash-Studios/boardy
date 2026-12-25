#!/usr/bin/env bun
/**
 * Writes the log contract's fixture from the real code, never by hand.
 * Each app's lines come from a process of its own with production's switches.
 * Values a run cannot repeat are replaced by `EXAMPLE`, and `version` is the digest of the rest.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "@app/tooling/lib";

export const CONTRACT = "packages/utils/contract/log-contract.json";

/** Fixed inputs, so the lines a consumer reads stay the same from run to run. */
const GIVEN = {
  release: "3216e3df",
  requestId: "0b9c3f9e-5a51-4f0e-9a3e-2d6f1f0c7a42",
  jobId: "6f1c2b8e-3d4a-4e5f-8a9b-0c1d2e3f4a5b",
  job: "digest",
  durationMs: 12,
};

/** Replaces a value a run cannot repeat, by its key, at any depth. */
const EXAMPLE = {
  time: "2026-01-15T09:30:00.000Z",
  durationMs: GIVEN.durationMs,
  stack: "Error: (the error's message)\n    at (the first frame)",
  fingerprint: "5f3a9c1e",
  uptimeSeconds: 86_400,
  rssMb: 182.4,
  heapUsedMb: 61.2,
  eventLoopLagMs: 1.5,
  errors: { last15min: 0, lastErrorAt: null },
} as const;

type Json = Record<string, unknown>;

function withExamples(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withExamples);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      key in EXAMPLE ? EXAMPLE[key as keyof typeof EXAMPLE] : withExamples(inner),
    ]),
  );
}

function shareOf(folder: string, env: Record<string, string>): Json {
  const child = Bun.spawnSync(["bun", "scripts/log-contract-lines.ts", JSON.stringify(GIVEN)], {
    cwd: join(ROOT, folder),
    // Only what the share needs, never a fork's `.env`.
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
  });
  if (child.exitCode !== 0)
    throw new Error(`${folder}'s share of the log contract failed:\n${child.stderr.toString()}`);
  return JSON.parse(child.stdout.toString().trim().split("\n").at(-1) ?? "") as Json;
}

export function producedContract(): Json {
  // The API's test environment (`apps/api/.env.test`); production's switches are set inside.
  const { lines: apiLines, metrics, ...rest } = shareOf("apps/api", { NODE_ENV: "test" });
  const { lines: webLines } = shareOf("apps/web", {
    NODE_ENV: "production",
    NEXT_PUBLIC_SENTRY_ENVIRONMENT: "production",
    NEXT_PUBLIC_RELEASE: GIVEN.release,
  });
  const lines = { ...(apiLines as Json), ...(webLines as Json) };
  return {
    generatedBy: "bun run log:contract, in the Codhash boilerplate: never edited by hand",
    exampleValues: Object.keys(EXAMPLE),
    ...rest,
    // Each line as the process writes it: one JSON object, its keys in their order.
    lines: Object.fromEntries(
      Object.entries(lines).map(([name, line]) => [name, JSON.stringify(withExamples(line))]),
    ),
    metrics: withExamples(metrics),
  };
}

/** Formatted as Biome formats it, so the check accepts the written file. */
export function contractText(produced: Json): string {
  const version = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(produced))
    .digest("hex")
    .slice(0, 12);
  const written = Bun.spawnSync(
    [join(ROOT, "node_modules/.bin/biome"), "format", `--stdin-file-path=${CONTRACT}`],
    { cwd: ROOT, stdin: new TextEncoder().encode(JSON.stringify({ version, ...produced })) },
  );
  if (written.exitCode !== 0) throw new Error(`biome could not format ${CONTRACT}`);
  return written.stdout.toString();
}

if (import.meta.main) {
  const text = contractText(producedContract());
  writeFileSync(join(ROOT, CONTRACT), text);
  console.log(`OK     ${CONTRACT}, version ${(JSON.parse(text) as Json).version}`);
}
