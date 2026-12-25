import { describe, expect, it } from "bun:test";
import { getInitials, hashColor } from "@/lib/format";

describe("getInitials", () => {
  it("takes first and last name initials", () => {
    expect(getInitials("Anna Dupont")).toBe("AD");
    expect(getInitials("Jean Michel Dupont")).toBe("JD");
  });

  it("handles single words and empties", () => {
    expect(getInitials("anna")).toBe("AN");
    expect(getInitials("  ")).toBe("?");
    expect(getInitials(null)).toBe("?");
  });
});

describe("hashColor", () => {
  it("is stable and maps onto a design token", () => {
    expect(hashColor("user-1")).toBe(hashColor("user-1"));
    expect(hashColor("user-1")).toMatch(/^var\(--color-avatar-[1-8]\)$/);
  });
});
