import { describe, expect, it } from "bun:test";
import { checkBounds, malformedId } from "../../../../src/modules/auth/bounds";

describe("checkBounds", () => {
  const rules = {
    name: { max: 5 },
    // Nullable like its column: clearing an avatar is a real action.
    image: { max: 50, url: true, nullable: true },
    slug: { max: 10, pattern: /^[a-z-]+$/ },
  };

  it("passes absent and valid fields", () => {
    expect(checkBounds(undefined, rules)).toBeNull();
    expect(checkBounds({ image: undefined }, rules)).toBeNull();
    expect(
      checkBounds({ name: "Anna", image: "https://x.test/a.png", slug: "my-org" }, rules),
    ).toBeNull();
  });

  it("refuses null for a field whose column is NOT NULL", () => {
    // Absent and null differ. Better Auth's `/update-user` accepts any value, so
    // `{"name": null}` would reach `SET name = NULL` on a `NOT NULL` column and answer 500.
    expect(checkBounds({ name: null }, rules)).toEqual({ field: "name", reason: "not_a_string" });
    expect(checkBounds({ slug: null }, rules)).toEqual({ field: "slug", reason: "not_a_string" });
  });

  it("refuses a value shorter than its minimum once its spaces are dropped", () => {
    const named = { name: { max: 5, min: 1 } };
    expect(checkBounds({ name: "" }, named)).toEqual({ field: "name", reason: "too_short" });
    expect(checkBounds({ name: "   " }, named)).toEqual({ field: "name", reason: "too_short" });
    expect(checkBounds({ name: " A " }, named)).toBeNull();
  });

  it("accepts null where the column accepts it", () => {
    // The control: refusing every null would pass the test above and break clearing an avatar.
    expect(checkBounds({ image: null }, rules)).toBeNull();
  });

  it("flags the first violation", () => {
    expect(checkBounds({ name: "toolong" }, rules)).toEqual({ field: "name", reason: "too_long" });
    expect(checkBounds({ image: "http://x.test/a.png" }, rules)).toEqual({
      field: "image",
      reason: "not_a_url",
    });
    expect(checkBounds({ image: "javascript:alert(1)" }, rules)).toEqual({
      field: "image",
      reason: "not_a_url",
    });
    expect(checkBounds({ slug: "Bad Slug" }, rules)).toEqual({
      field: "slug",
      reason: "invalid_format",
    });
    expect(checkBounds({ name: 42 }, rules)).toEqual({ field: "name", reason: "not_a_string" });
  });
});

describe("malformedId", () => {
  const uuid = "0b0c8f8e-3a9d-4c1e-9f2a-6d1e2b3c4d5e";

  it("passes UUIDs, absent fields and values that are not strings", () => {
    expect(malformedId({ organizationId: uuid, memberId: uuid }, { id: uuid })).toBeNull();
    expect(malformedId(undefined, undefined)).toBeNull();
    expect(malformedId({ organizationId: 42 }, null)).toBeNull();
  });

  it("names the first id that is not a UUID, in the body or the query", () => {
    expect(malformedId({ memberId: "x" }, undefined)).toBe("memberId");
    expect(malformedId({ organizationId: "" }, undefined)).toBe("organizationId");
    expect(malformedId(undefined, { organizationId: `${uuid}'` })).toBe("organizationId");
    expect(malformedId(undefined, { id: "x" })).toBe("id");
  });

  it("accepts an address or a UUID where either names a member", () => {
    // `/organization/remove-member` looks the value up by email when it contains "@".
    expect(malformedId({ memberIdOrEmail: "guest@example.test" }, undefined)).toBeNull();
    expect(malformedId({ memberIdOrEmail: uuid }, undefined)).toBeNull();
    expect(malformedId({ memberIdOrEmail: "x" }, undefined)).toBe("memberIdOrEmail");
  });

  it("reads `id` from the query only", () => {
    expect(malformedId({ id: "not-an-id-field-here" }, undefined)).toBeNull();
  });
});
