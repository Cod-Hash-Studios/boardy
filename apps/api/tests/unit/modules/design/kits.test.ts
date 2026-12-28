import { describe, expect, it } from "bun:test";
import { LOCALES } from "@app/types";
import { componentSpecSchema } from "@app/types/modules/design/dto";
import { DESIGN_KITS } from "@app/types/modules/design/enums";
import { KIT_LOOKS, type KitColor } from "@app/types/modules/design/kits";
import { partNameSchema, screenPathSchema } from "@app/types/modules/screens/inputs";
import { bringingOf } from "../../../../src/modules/design/bring";
import { kitOf, kitScreens } from "../../../../src/modules/design/kits";
import { surveyOf } from "../../../../src/modules/design/survey";
import { kindsOf, tokensOf } from "../../../../src/modules/design/tokens";
import { faultsOf } from "../../../../src/modules/screens";

const KITS = DESIGN_KITS.flatMap((kit) => LOCALES.map((locale) => [kit, locale] as const));

const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one: string, other: string) => {
  const [low = 0, high = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
};

/** What a component or a screen of a kit lays on what. */
const LAID: readonly (readonly [KitColor, KitColor])[] = [
  ["ink", "ground"],
  ["ink", "surface"],
  ["ink", "accent-soft"],
  ["ink-soft", "ground"],
  ["ink-soft", "surface"],
  ["accent", "ground"],
  ["on-accent", "accent"],
  ["good", "surface"],
  ["danger", "surface"],
  ["danger", "ground"],
];

describe("DSG-21: the kits", () => {
  it.each(DESIGN_KITS)(
    "%s reads in both its themes: 4.5:1 for each colour laid on another",
    (kit) => {
      const { light, dark } = KIT_LOOKS[kit];
      const low = [light, dark].flatMap((look, at) =>
        LAID.filter(([on, under]) => contrast(look[on], look[under]) < 4.5).map(
          ([on, under]) => `${at ? "dark" : "light"} ${on} on ${under}`,
        ),
      );
      expect(low).toEqual([]);
    },
  );

  it.each(KITS)(
    "%s in %s writes no value in full, and asks for no token it does not give",
    (kit, locale) => {
      const { css, parts } = kitOf(kit, locale);
      const screens = kitScreens(kit, locale, true);
      const files = new Map([...parts, ...screens.map((one) => [one.path, one.html] as const)]);
      expect(surveyOf(files, tokensOf(css)).distinct).toEqual({ color: 0, size: 0, radius: 0 });
      const given = new Set(tokensOf(css).map((token) => token.name));
      const asked = [...files.values()].flatMap((text) =>
        [...text.matchAll(/var\((--[\w-]+)/g)].map(([, name = ""]) => name),
      );
      expect(asked.filter((name) => !given.has(name))).toEqual([]);
      expect([...kindsOf(tokensOf(css)).values()].filter((kind) => kind === "other")).toHaveLength(
        1,
      );
    },
  );

  it.each(KITS)(
    "%s in %s holds components that declare themselves, and uses them rightly",
    (kit, locale) => {
      const { parts } = kitOf(kit, locale);
      const screens = kitScreens(kit, locale, true);
      expect(parts.size).toBe(6);
      for (const [path, text] of parts) {
        const spec = /data-cb-component>([\s\S]*?)<\/script>/.exec(text)?.[1] ?? "";
        expect(componentSpecSchema.safeParse(JSON.parse(spec)).success).toBe(true);
        expect(faultsOf(path, text, parts)).toEqual([]);
        expect(partNameSchema.safeParse(path.slice("parts/".length)).success).toBe(true);
      }
      for (const { path, html } of screens) {
        // The sheet of the components shows each value and each state, the main button's among them.
        const asked = faultsOf(path, html, parts).filter((one) => one.fault !== "repeated");
        expect(asked).toEqual([]);
        expect(screenPathSchema.safeParse(path).success).toBe(true);
      }
    },
  );
});

it("shows a kit's dark half to a project that has a dark theme alone", () => {
  const halves = (dark: boolean) =>
    kitScreens("plain", "en", dark).map(({ html }) => html.match(/<section/g)?.length);
  expect(halves(true)).toEqual([2, 1, 2]);
  expect(halves(false)).toEqual([1, 1, 1]);
  const text = kitScreens("plain", "en", false).map(({ html }) => html);
  expect(text.join("")).not.toMatch(/data-theme|>(light|dark)</i);
});

describe("what a board takes from elsewhere", () => {
  const { css, parts } = kitOf("plain", "en");
  const offered = { tokens: tokensOf(css), parts };

  it("writes the kit's own sheet in a project that has none", () => {
    const taken = bringingOf("", new Map(), offered);
    expect(tokensOf(taken.sheet ?? "")).toEqual(tokensOf(css));
    expect(taken.parts).toEqual(parts);
  });

  it("keeps every byte of the project's sheet, its values and its themes", () => {
    const own = `:root{--ink:#123456}\n[data-theme="nuit"]{--ink:#fff}\n[data-theme=dark]{--ink:#eee}`;
    const { sheet = "", tokens } = bringingOf(own, new Map(), offered);
    expect(sheet.startsWith(`:root{--ink:#123456}\n[data-theme="nuit"]{--ink:#fff}\n`)).toBe(true);
    expect(tokens).not.toContain("--ink");
    const ink = tokensOf(sheet).find((token) => token.name === "--ink");
    expect(ink).toMatchObject({ value: "#123456", themes: { nuit: "#fff", dark: "#eee" } });
    // The dark theme both have takes the kit's; the project's own theme is given nothing.
    const accent = tokensOf(sheet).find((token) => token.name === "--accent");
    expect(accent?.themes).toEqual({ dark: KIT_LOOKS.plain.dark.accent });
  });

  it("gives a project with tokens and no theme none", () => {
    const { sheet = "" } = bringingOf(":root{--ink:#123456}", new Map(), offered);
    expect(tokensOf(sheet).flatMap((token) => Object.keys(token.themes))).toEqual([]);
  });

  it("refuses a sheet left open, which would swallow what is added", () => {
    expect(() => bringingOf(":root{--ink:#123456", new Map(), offered)).toThrow("last rule");
  });

  it("leaves a part of the board's own under the same path, and names it", () => {
    const held = new Map([["parts/button.html", "<button>Le mien</button>"]]);
    const taken = bringingOf(css, held, offered);
    expect(taken.kept).toEqual(["parts/button.html"]);
    expect(taken.parts.has("parts/button.html")).toBe(false);
    expect(taken.parts.size).toBe(5);
    expect(taken.sheet).toBeUndefined();
  });
});
