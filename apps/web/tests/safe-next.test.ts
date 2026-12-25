import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import { safeNextPath } from "@/lib/safe-next";

/**
 * The URL parser strips these anywhere, so between two slashes each one leaves `//evil.example`.
 * Each case asserts the resolution too, so the danger is shown rather than assumed.
 */
const STRIPPED_BY_THE_PARSER = [
  ["tab", `/${String.fromCharCode(9)}/evil.example`],
  ["line feed", `/${String.fromCharCode(10)}/evil.example`],
  ["carriage return", `/${String.fromCharCode(13)}/evil.example`],
] as const;

describe("safeNextPath", () => {
  it("accepts same-origin paths", () => {
    expect(safeNextPath("/fr/dashboard")).toBe("/fr/dashboard");
    expect(safeNextPath("/en/invitations/abc?x=1")).toBe("/en/invitations/abc?x=1");
    expect(safeNextPath("/fr/elements#section")).toBe("/fr/elements#section");
  });

  it("rejects anything that could leave the origin", () => {
    expect(safeNextPath("https://evil.example")).toBeNull();
    expect(safeNextPath("//evil.example")).toBeNull();
    expect(safeNextPath("/\\evil.example")).toBeNull();
    expect(safeNextPath("javascript:alert(1)")).toBeNull();
    expect(safeNextPath("")).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
  });

  it.each(STRIPPED_BY_THE_PARSER)(
    "rejects a %s, which the URL parser removes before parsing",
    (_name, value) => {
      // The control: what the browser would do with the value had the guard returned it.
      expect(new URL(value, "https://app.example").origin).toBe("https://evil.example");
      expect(safeNextPath(value)).toBeNull();
    },
  );

  it("rejects a path whose resolution is protocol-relative", () => {
    // Dot segments collapse into a leading `//`.
    for (const value of ["/.//evil.example", "/a/..//evil.example", "/%2e//evil.example"]) {
      expect(
        new URL(new URL(value, "https://app.example").pathname, "https://app.example").origin,
      ).toBe("https://evil.example");
      expect(safeNextPath(value)).toBeNull();
    }
  });

  it("keeps the first of a repeated parameter, and validates it like any other", () => {
    expect(safeNextPath(["/invoices", "/account"])).toBe("/invoices");
    expect(safeNextPath(["//evil.example", "/invoices"])).toBeNull();
    expect(safeNextPath([])).toBeNull();
  });

  it("returns the parser's resolution, not the raw string", () => {
    // The caller navigates to what was validated, so the value comes back normalised.
    expect(safeNextPath("/fr/a/../b")).toBe("/fr/b");
    expect(safeNextPath("/fr/./elements")).toBe("/fr/elements");
  });
});

/** Generated inputs, weighted towards the characters a URL parser treats specially. */
const SPECIAL = [
  "/",
  "\\",
  ".",
  ":",
  "@",
  "?",
  "#",
  "%",
  "2",
  "5",
  "c",
  "e",
  "f",
  "a",
  "h",
  "t",
  "p",
  "s",
  " ",
  "\t",
  "\n",
  "\r",
  "\u0000",
  "\u3002",
  "\uff0f",
  "\uff3c",
];
// Built from the segments that dot removal and slash handling act on, so they come up every run.
const segments = fc
  .array(fc.constantFrom("", ".", "..", "%2e", "%2E%2e", "\\", "a", "evil.example"), {
    minLength: 1,
    maxLength: 6,
  })
  .map((parts) => `/${parts.join("/")}`);
const hostile = fc.oneof(
  segments,
  fc.string({ unit: fc.constantFrom(...SPECIAL), maxLength: 24 }),
  fc.string({ unit: fc.constantFrom(...SPECIAL), maxLength: 24 }).map((rest) => `/${rest}`),
  fc.webUrl(),
  fc.string({ unit: "grapheme", maxLength: 24 }),
);
const BASES = ["https://app.example", "http://localhost:3000"];

describe("safeNextPath, by property", () => {
  it("never accepts a value that resolves to another origin", () => {
    fc.assert(
      fc.property(hostile, (value) => {
        const accepted = safeNextPath(value);
        if (accepted === null) return;
        for (const base of BASES) expect(new URL(accepted, base).origin).toBe(base);
      }),
      { numRuns: 5000 },
    );
  });

  it("accepts its own output unchanged", () => {
    fc.assert(
      fc.property(hostile, (value) => {
        const accepted = safeNextPath(value);
        if (accepted !== null) expect(safeNextPath(accepted)).toBe(accepted);
      }),
      { numRuns: 2000 },
    );
  });

  it("accepts every well-formed path that resolves to a single-slash path", () => {
    const singleSlash = (p: string) => {
      try {
        return !p.startsWith("//") && !new URL(p, BASES[0]).pathname.startsWith("//");
      } catch {
        return false;
      }
    };
    const path = fc.webPath().filter((p) => p.startsWith("/") && singleSlash(p));
    fc.assert(
      fc.property(path, fc.webQueryParameters(), (pathname, query) => {
        const value = query ? `${pathname}?${query}` : pathname;
        const accepted = safeNextPath(value);
        expect(accepted).not.toBeNull();
        expect(new URL(accepted ?? "", BASES[0]).href).toBe(new URL(value, BASES[0]).href);
      }),
      { numRuns: 1000 },
    );
  });
});
