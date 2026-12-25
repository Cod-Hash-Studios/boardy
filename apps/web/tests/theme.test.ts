import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { read } from "@app/testing/files";
import { ROOT } from "@app/tooling/lib";
import { __unstable__loadDesignSystem } from "@tailwindcss/node";
import { DEFAULT_PRESET, PRESET_COOKIE, presetCookie, presetOf } from "../src/lib/theme-preset";

/**
 * The theme's structure: only its colours exist,
 * its text face has tabular figures, and the preset a cookie names is read
 * safely. Compiled by the Tailwind the build uses, from `globals.css`.
 */
const designSystem = await __unstable__loadDesignSystem(
  await read("apps/web/src/app/globals.css"),
  { base: `${ROOT}/apps/web/src/app` },
);

/** The CSS each class compiles to, `null` for a class that draws nothing. */
const compiled = (classes: string[]) => designSystem.candidatesToCss(classes);

describe("the theme's palette", () => {
  it("draws no colour of Tailwind's own palette", () => {
    const palette = ["bg-blue-500", "text-white", "bg-black", "border-red-600", "fill-slate-900"];
    expect(compiled(palette)).toEqual(palette.map(() => null));
  });

  it("draws the theme's colours, its widths and the keywords", async () => {
    const css = compiled([
      "bg-primary",
      "bg-transparent",
      "text-current",
      "max-w-column",
      "max-w-reading",
    ]);
    expect(css.map((rule) => rule !== null)).toEqual([true, true, true, true, true]);
    // The column's width, not a spacing step of the same name (`max-w-page`
    // once read `--spacing-page`).
    const column = /--container-column:\s*([^;]+);/.exec(
      await read("apps/web/src/app/globals.css"),
    );
    expect(css[3]).toContain(`max-width: ${column?.[1]}`);
  });
});

/**
 * The OpenType feature tags of a WOFF2 file: its table directory read, then
 * its one Brotli stream, where `GSUB`'s feature list writes each tag in ASCII.
 */
function featureTags(path: string): string {
  const file = readFileSync(path);
  const tables = file.readUInt16BE(12);
  const compressed = file.readUInt32BE(20);
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (let byte = 0; byte < 5; byte++) {
      const next = file[at++] ?? 0;
      value = (value << 7) | (next & 0x7f);
      if (!(next & 0x80)) return value;
    }
    throw new Error(`${path}: a length past five bytes`);
  };
  for (let table = 0; table < tables; table++) {
    const flags = file[at++] ?? 0;
    if ((flags & 0x3f) === 0x3f) at += 4;
    base128();
    const known = flags & 0x3f;
    const transformed = known === 10 || known === 11 ? flags >> 6 === 0 : flags >> 6 !== 0;
    if (transformed) base128();
  }
  return brotliDecompressSync(file.subarray(at, at + compressed)).toString("latin1");
}

describe("the text face", () => {
  it("has tabular figures, which the body and the numeric role set", () => {
    // The control: a feature no face of the app has is not found.
    for (const face of ["geist-latin"]) {
      const tags = featureTags(`${ROOT}/apps/web/src/app/fonts/${face}.woff2`);
      expect(`${face}: ${tags.includes("tnum")}`).toBe(`${face}: true`);
      expect(tags.includes("zzzz")).toBe(false);
    }
  });
});

describe("the veil behind what floats", () => {
  it("dims and blurs by the preset's tokens, and drops the blur when less transparency is asked", () => {
    const scrim = compiled(["modal-scrim"])[0] ?? "";
    expect(scrim.includes("var(--overlay)")).toBe(true);
    expect(scrim.includes("blur(var(--overlay-blur))")).toBe(true);
    expect(/prefers-reduced-transparency: reduce[^}]*backdrop-filter: none/.test(scrim)).toBe(true);
  });

  it("is chosen by every preset", async () => {
    const css = await read("apps/web/src/app/globals.css");
    const presets = css.slice(css.indexOf("presets:start"));
    const blocks = [...presets.matchAll(/:root\[data-preset="(\w+)"\] \{([^}]*)\}/g)];
    expect(blocks.length).toBeGreaterThan(0);
    expect(
      blocks.filter(([, , body = ""]) => !body.includes("--overlay-blur:")).map(([, id]) => id),
    ).toEqual([]);
  });
});

describe("the preset a cookie names", () => {
  it("is one of the presets, the default for anything else", () => {
    expect(presetOf("warm")).toBe("warm");
    expect(presetOf(undefined)).toBe(DEFAULT_PRESET);
    expect(presetOf("purple")).toBe(DEFAULT_PRESET);
    expect(presetOf('soft"><script>')).toBe(DEFAULT_PRESET);
  });

  it("is written Secure on https only, for a year, on every path", () => {
    expect(presetCookie("soft", "https:")).toBe(
      `${PRESET_COOKIE}=soft; Path=/; Max-Age=31536000; SameSite=Lax; Secure`,
    );
    expect(presetCookie("soft", "http:")).not.toContain("Secure");
  });
});
