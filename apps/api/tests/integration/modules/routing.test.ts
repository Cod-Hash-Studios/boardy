import { describe, expect, it } from "bun:test";
import type { RouteEntry } from "@app/types";

/** A raw entry skips the JSON and CSRF guards, so only a public route may be raw. */
describe("a raw operation", () => {
  it("is declared public, and only public", () => {
    const declared = (entry: RouteEntry) => entry.raw;
    expect(declared({ status: 204, tenancy: "public", raw: true })).toBe(true);
    // @ts-expect-error raw is never on an operation of a session's tenancy
    expect(declared({ status: 204, tenancy: "organization", raw: true })).toBe(true);
    // @ts-expect-error raw is never on an operation of a session's tenancy
    expect(declared({ status: 204, tenancy: "person", raw: true })).toBe(true);
  });
});
