import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { drain } from "../../../src/db/batch";

/**
 * Reads a backlog a batch at a time, from the last row's cursor or afresh from a page that
 * consumes its rows. A run stopped at its bound warns, and the next run resumes.
 */
describe("drain()", () => {
  const warned: string[] = [];
  let spy: { mockRestore: () => void } | undefined;
  beforeEach(() => {
    warned.length = 0;
    spy = spyOn(console, "warn").mockImplementation((line: unknown) => {
      warned.push(String(line));
    });
  });
  afterEach(() => spy?.mockRestore());

  /** Also records every page it was asked for. */
  function backlog(size: number) {
    const rows = Array.from({ length: size }, (_, i) => i + 1);
    const asked: (number | null)[] = [];
    return {
      asked,
      page: (batchSize: number) => async (after: number | null) => {
        asked.push(after);
        return rows.filter((id) => after === null || id > after).slice(0, batchSize);
      },
    };
  }

  it("reads batch after batch from the last row's cursor, until a short one", async () => {
    const { asked, page } = backlog(7);
    const handled: number[] = [];
    const drained = await drain({
      label: "probe",
      batchSize: 3,
      page: page(3),
      cursorOf: (id) => id,
      each: async (id) => {
        handled.push(id);
      },
    });
    expect(drained).toEqual({ read: 7, exhausted: true });
    expect(handled).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(asked).toEqual([null, 3, 6]);
    expect(warned).toEqual([]);
  });

  it("reads one more batch after a full last one, which comes empty", async () => {
    const { asked, page } = backlog(6);
    expect(
      await drain({ label: "probe", batchSize: 3, page: page(3), cursorOf: (id) => id }),
    ).toEqual({ read: 6, exhausted: true });
    expect(asked).toEqual([null, 3, 6]);
  });

  it("stops at its bound, warns and says so, and the next run resumes from what the first left", async () => {
    const left = Array.from({ length: 10 }, (_, i) => i + 1);
    // A page that deletes its batch.
    const page = async () => left.splice(0, 3);
    const options = { label: "probe", consumes: true, batchSize: 3, maxBatches: 2, page } as const;
    expect(await drain(options)).toEqual({ read: 6, exhausted: false });
    expect(left).toEqual([7, 8, 9, 10]);
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain("a backlog stopped at its bound, the next run resumes");
    expect(warned[0]).toContain('"label":"probe"');
    expect(await drain(options)).toEqual({ read: 4, exhausted: true });
    expect(left).toEqual([]);
    expect(warned).toHaveLength(1);
  });

  it("reads nothing of an empty backlog, and says it is drained", async () => {
    const { asked, page } = backlog(0);
    expect(
      await drain({ label: "probe", batchSize: 3, page: page(3), cursorOf: (id) => id }),
    ).toEqual({ read: 0, exhausted: true });
    expect(asked).toEqual([null]);
  });
});
