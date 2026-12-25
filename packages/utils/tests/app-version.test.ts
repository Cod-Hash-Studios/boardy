import { describe, expect, it } from "bun:test";
import { LIMITS } from "@app/types";
import fc from "fast-check";
import { compareAppVersions, parseAppVersion } from "../src/app-version";

const SEED = { seed: 20261122, numRuns: 2000 };

const part = fc.oneof(
  fc.nat({ max: 20 }),
  fc.nat(),
  fc.constant(Number.MAX_SAFE_INTEGER),
  fc.bigInt({ min: 0n, max: 10n ** 25n }),
);
const triple = fc.tuple(part, part, part);
const spell = ([a, b, c]: readonly (number | bigint)[]) => `${a}.${b}.${c}`;
const big = (value: number | bigint) => BigInt(value);

describe("parseAppVersion()", () => {
  it("reads three runs of digits", () => {
    expect(parseAppVersion("1.4.0")).not.toBeNull();
    expect(parseAppVersion("0.0.0")).not.toBeNull();
    expect(parseAppVersion("12.345.6789")).not.toBeNull();
  });

  it("reads a leading zero as the number it spells", () => {
    const zero = parseAppVersion("01.4.0");
    const plain = parseAppVersion("1.4.0");
    if (!zero || !plain) throw new Error("both parse");
    expect(compareAppVersions(zero, plain)).toBe(0);
  });

  it("refuses every spelling off the grammar", () => {
    const off = fc.oneof(
      fc.constantFrom(
        "",
        "1",
        "1.4",
        "1.4.0.1",
        "v1.4.0",
        "=1.4.0",
        "1.4.x",
        "1.4.0-beta",
        "1.4.0-beta.1",
        "1.4.0+5",
        " 1.4.0",
        "1.4.0 ",
        "1.0.0, 2.0.0",
        "1..0",
        ".1.0",
        "1.0.",
        "١.٢.٣",
        "1.4.0\n",
      ),
      fc
        .tuple(triple, fc.constantFrom("v", "=", "^", "~", " ", "-"), fc.boolean())
        .map(([t, mark, before]) => (before ? `${mark}${spell(t)}` : `${spell(t)}${mark}x`)),
      fc.tuple(triple, part).map(([t, extra]) => `${spell(t)}.${extra}`),
      fc.tuple(part, part).map(([a, b]) => `${a}.${b}`),
      fc
        .tuple(triple, fc.string({ minLength: 1, maxLength: 8 }))
        .map(([t, tag]) => `${spell(t)}-${tag}`),
      fc
        .tuple(triple, fc.string({ minLength: 1, maxLength: 8 }))
        .map(([t, tag]) => `${spell(t)}+${tag}`),
    );
    fc.assert(
      fc.property(off, (text) => {
        expect(parseAppVersion(text)).toBeNull();
      }),
      SEED,
    );
  });

  it("refuses a version past its length before reading it", () => {
    const long = `1.0.${"0".repeat(LIMITS.appVersionLength)}`;
    expect(parseAppVersion(long)).toBeNull();
    expect(parseAppVersion(`1.0.${"0".repeat(LIMITS.appVersionLength - 4)}`)).not.toBeNull();
  });
});

describe("compareAppVersions()", () => {
  const parsed = triple.filter((t) => spell(t).length <= LIMITS.appVersionLength);
  const order = (a: readonly (number | bigint)[], b: readonly (number | bigint)[]) => {
    for (let index = 0; index < 3; index += 1) {
      const left = big(a[index] ?? 0);
      const right = big(b[index] ?? 0);
      if (left !== right) return left < right ? -1 : 1;
    }
    return 0;
  };
  const read = (t: readonly (number | bigint)[]) => {
    const version = parseAppVersion(spell(t));
    if (!version) throw new Error(`${spell(t)} parses`);
    return version;
  };

  it("orders by the three integers, in order, past Number.MAX_SAFE_INTEGER too", () => {
    fc.assert(
      fc.property(parsed, parsed, (a, b) => {
        expect(compareAppVersions(read(a), read(b))).toBe(order(a, b));
      }),
      SEED,
    );
  });

  it("is antisymmetric and transitive", () => {
    fc.assert(
      fc.property(parsed, parsed, parsed, (a, b, c) => {
        const [x, y, z] = [read(a), read(b), read(c)];
        expect(compareAppVersions(x, y) + compareAppVersions(y, x)).toBe(0);
        if (compareAppVersions(x, y) <= 0 && compareAppVersions(y, z) <= 0)
          expect(compareAppVersions(x, z)).toBeLessThanOrEqual(0);
      }),
      SEED,
    );
  });

  it("orders 1.10.0 above 1.9.0, where text would not", () => {
    expect(compareAppVersions(read([1, 10, 0]), read([1, 9, 0]))).toBe(1);
  });
});
