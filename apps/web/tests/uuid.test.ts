import { describe, expect, it } from "bun:test";
import { isUuid } from "@app/types";
import { z } from "zod";

/** `isUuid` must agree with the API, so the API's rule `z.uuid()` is the oracle, not another pattern. */
const apiRule = z.uuid();

const CASES = [
  "01234567-89ab-4cde-8f01-23456789abcd",
  "01234567-89AB-4CDE-8F01-23456789ABCD",
  // Version nibbles 0 and 9: hex-shaped, and not UUIDs.
  "01234567-89ab-0cde-8f01-23456789abcd",
  "01234567-89ab-9cde-8f01-23456789abcd",
  // Variant nibble c.
  "01234567-89ab-4cde-cf01-23456789abcd",
  "00000000-0000-0000-0000-000000000000",
  "ffffffff-ffff-ffff-ffff-ffffffffffff",
  "not-a-uuid",
  "",
  "01234567-89ab-4cde-8f01-23456789abcd ",
];

describe("isUuid", () => {
  it.each(CASES)("agrees with the API's z.uuid() on %p", (value) => {
    expect(isUuid(value)).toBe(apiRule.safeParse(value).success);
  });

  it("rejects a hex-shaped id with version nibble 0, which the API refuses", () => {
    // Accepted, it would get a 400 from the API, and the detail route would answer 200 instead of 404.
    expect(isUuid("01234567-89ab-0cde-8f01-23456789abcd")).toBe(false);
  });
});
