import { spyOn } from "bun:test";

/** Also returns every line logged, so a test can prove what none of them holds. */
export async function securityEventsDuring(
  run: () => Promise<unknown>,
): Promise<{ events: Record<string, unknown>[]; lines: string[] }> {
  const lines: string[] = [];
  const keep = (line: unknown) => {
    lines.push(String(line));
  };
  const info = spyOn(console, "log").mockImplementation(keep);
  const warn = spyOn(console, "warn").mockImplementation(keep);
  try {
    await run();
  } finally {
    info.mockRestore();
    warn.mockRestore();
  }
  // Drops the request id every line carries, so an event compares by what it records.
  const events = lines
    .filter((line) => line.includes('"event":"auth.'))
    .map((line) => {
      const { requestId: _requestId, ...event } = JSON.parse(
        line.slice(line.indexOf("{")),
      ) as Record<string, unknown>;
      return event;
    });
  return { events, lines };
}

/** Platform events go to the log only, at `warn`. */
export async function platformEventsDuring(
  run: () => Promise<unknown>,
): Promise<Record<string, unknown>[]> {
  const lines: string[] = [];
  const spy = spyOn(console, "warn").mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return lines
    .filter((line) => line.includes('"event":"platform.'))
    .map((line) => JSON.parse(line.slice(line.indexOf("{"))) as Record<string, unknown>);
}
