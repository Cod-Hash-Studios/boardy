import { describe, expect, it } from "bun:test";
import { LIMITS, SLUG } from "@app/types";
import { slugify } from "@/modules/organizations/slug";

describe("slugify", () => {
  it("normalises accents, spaces and symbols", () => {
    expect(slugify("Société Générale & Co", { suffix: false })).toBe("societe-generale-co");
    expect(slugify("  --Acme--  ", { suffix: false })).toBe("acme");
  });

  it("never returns an empty stem", () => {
    expect(slugify("!!!", { suffix: false })).toBe("org");
  });

  it("fits the slug the API accepts, suffix included", () => {
    expect(slugify("a".repeat(100))).toHaveLength(LIMITS.organizationSlug);
  });

  it("never ends its stem on a hyphen after the cut", () => {
    const stem = slugify(`${"a".repeat(LIMITS.organizationSlug - 10)} b`, { suffix: false });
    expect(stem).toBe("a".repeat(LIMITS.organizationSlug - 10));
  });

  it.each(["Société Générale & Co", "!!!", "a".repeat(100), "--Ünïcödé--"])(
    "writes a slug the API accepts from %p",
    (name) => {
      expect(SLUG.test(slugify(name))).toBe(true);
    },
  );

  it("adds a random suffix by default", () => {
    const a = slugify("Acme");
    const b = slugify("Acme");
    expect(a).toMatch(/^acme-[0-9a-f]{8}$/);
    expect(a).not.toBe(b);
  });
});
