import { describe, expect, it } from "bun:test";
import { defineHook, unfilledHooks } from "../../../src/common/hooks";
import { registerModuleHooks } from "../../../src/hooks";

/**
 * The registry is global, so each test fills the hook it declares before it ends and the
 * next `registerModuleHooks()` passes.
 */
describe("a module hook", () => {
  it("refuses to be read before it is filled, naming where to fill it", () => {
    const hook = defineHook<() => string>("test.readBeforeFilled");
    expect(() => hook.get()).toThrow(/registerModuleHooks\(\) in src\/hooks\.ts/);
    hook.set(() => "filled");
    expect(hook.get()()).toBe("filled");
  });

  it("keeps registerModuleHooks() from finishing while it is empty", () => {
    const hook = defineHook<() => void>("test.declaredNotFilled");
    expect(unfilledHooks()).toContain("test.declaredNotFilled");
    expect(() => registerModuleHooks()).toThrow(/test\.declaredNotFilled/);
    hook.set(() => undefined);
    expect(() => registerModuleHooks()).not.toThrow();
  });

  it("is declared once", () => {
    defineHook<() => void>("test.declaredOnce").set(() => undefined);
    expect(() => defineHook("test.declaredOnce")).toThrow(/declared twice/);
  });
});
