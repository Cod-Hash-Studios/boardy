import { describe, expect, it, spyOn } from "bun:test";
import { retryOnContention } from "../../../src/db/migrator";

/** Shaped as postgres-js throws a server error: its SQLSTATE on `code`. */
function serverError(code: string): Error {
  return Object.assign(new Error(`server error ${code}`), { code });
}

/** Captures the retries' warning lines. */
async function warningsDuring<T>(
  run: () => Promise<T>,
): Promise<{ result: unknown; lines: string[] }> {
  const lines: string[] = [];
  const spy = spyOn(console, "warn").mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
  try {
    return { result: await run().catch((error: unknown) => error), lines };
  } finally {
    spy.mockRestore();
  }
}

describe("retryOnContention", () => {
  it("runs again a migration aborted for a lock, and logs each retry", async () => {
    let calls = 0;
    const { result, lines } = await warningsDuring(() =>
      retryOnContention(
        async () => {
          calls++;
          if (calls < 3) throw serverError(calls === 1 ? "55P03" : "40P01");
          return "migrated";
        },
        { pauseMs: 1 },
      ),
    );
    expect(result).toBe("migrated");
    expect(calls).toBe(3);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("migration aborted for a lock, retrying");
    expect(lines[0]).toContain('"sqlstate":"55P03"');
  });

  it("gives up after its attempts and throws the last error", async () => {
    let calls = 0;
    const { result } = await warningsDuring(() =>
      retryOnContention(
        async () => {
          calls++;
          throw serverError("55P03");
        },
        { attempts: 3, pauseMs: 1 },
      ),
    );
    expect(calls).toBe(3);
    expect((result as { code?: string }).code).toBe("55P03");
  });

  it("never runs again a migration that failed for another reason", async () => {
    let calls = 0;
    const { result, lines } = await warningsDuring(() =>
      retryOnContention(
        async () => {
          calls++;
          throw serverError("42P07");
        },
        { pauseMs: 1 },
      ),
    );
    expect(calls).toBe(1);
    expect((result as { code?: string }).code).toBe("42P07");
    expect(lines).toEqual([]);
  });
});
