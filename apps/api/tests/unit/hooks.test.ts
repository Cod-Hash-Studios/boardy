import { describe, expect, it } from "bun:test";
import { unfilledHooks } from "../../src/common/hooks";
// Declares every module's hooks, as the API's and the worker's boot do.
import "../../src/hooks";

/**
 * The preload fills every module's hooks, so a file that never builds the app still passes
 * when it runs first in its process. Read at load, before any test runs, so only the
 * preload can have filled them.
 */
const unfilledAtLoad = unfilledHooks();

describe("the module hooks, as a test file loads", () => {
  it("are filled before any test runs, as every process fills them at boot", () => {
    expect(unfilledAtLoad).toEqual([]);
  });
});
