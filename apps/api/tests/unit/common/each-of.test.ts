import { describe, expect, it } from "bun:test";
import { eachOf } from "../../../src/common/each-of";

describe("eachOf", () => {
  it("answers in the items' order, never more at once than asked", async () => {
    let running = 0;
    let most = 0;
    const answers = await eachOf([5, 1, 4, 2, 3], 2, async (turns) => {
      most = Math.max(most, ++running);
      for (let turn = 0; turn < turns; turn++) await Promise.resolve();
      running--;
      return turns * 10;
    });
    expect(answers).toEqual([50, 10, 40, 20, 30]);
    expect(most).toBe(2);
  });
});
