import { describe, expect, it } from "bun:test";
import { deploymentNeeds } from "../../../src/common/requirements";

/** Each module's boot check builds its needs on this rule (`modules/storage/boot.ts`, `modules/ai/boot.ts`). */
describe("a deployment's needs", () => {
  const needs = [
    { feature: "a needs x", required: true, configured: false },
    { feature: "b needs y", required: false, configured: false },
    { feature: "c needs z", required: true, configured: true },
  ];

  it("refuses a required need not configured in a deployment, and warns of any other", () => {
    expect(deploymentNeeds(needs, { production: true, loopbackOnly: false })).toEqual({
      refused: ["a needs x"],
      warned: ["b needs y"],
    });
  });

  it("says nothing outside a deployment: in development, or on the loopback-only stack", () => {
    const none = { refused: [], warned: [] };
    expect(deploymentNeeds(needs, { production: false, loopbackOnly: false })).toEqual(none);
    expect(deploymentNeeds(needs, { production: true, loopbackOnly: true })).toEqual(none);
  });
});
