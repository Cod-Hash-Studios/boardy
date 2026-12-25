import { describe, expect, it } from "bun:test";
import { cn } from "@/lib/utils";

describe("cn", () => {
  it("lets a role of the type ramp replace the size, weight and leading before it", () => {
    // A dialog's title passed `type-title` must lose the primitive's `type-heading`.
    expect(cn("type-heading", "type-title")).toBe("type-title");
    expect(cn("type-label font-medium leading-none", "type-caption")).toBe("type-caption");
    // A weight beside a role adds to it, and a size after it wins.
    expect(cn("type-body", "font-medium")).toBe("type-body font-medium");
    expect(cn("type-body", "text-xs")).toBe("text-xs");
  });

  it("lets a radius role replace the one before it", () => {
    expect(cn("rounded-window", "rounded-none")).toBe("rounded-none");
    expect(cn("rounded-control", "rounded-surface")).toBe("rounded-surface");
  });
});
