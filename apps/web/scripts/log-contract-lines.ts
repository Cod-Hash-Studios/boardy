#!/usr/bin/env bun
/**
 * Prints the web's access line, as production writes it, for the log
 * contract fixture. `scripts/log-contract.ts` runs it with `NODE_ENV=production`.
 */

import { logRequest } from "@/lib/observability";

const GIVEN = JSON.parse(Bun.argv[2] ?? "{}") as { requestId: string; durationMs: number };

const written: string[] = [];
const write = console.log;
console.log = (line: unknown) => {
  written.push(String(line));
};
try {
  logRequest({
    requestId: GIVEN.requestId,
    method: "GET",
    path: "/api/v1/projects/42",
    status: 200,
    durationMs: GIVEN.durationMs,
  });
} finally {
  console.log = write;
}
if (written.length !== 1) throw new Error(`expected one access line, found ${written.length}`);
process.stdout.write(
  `${JSON.stringify({ lines: { webRequest: JSON.parse(written[0] as string) } })}\n`,
);
