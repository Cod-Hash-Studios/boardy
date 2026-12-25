import { expect, it } from "bun:test";
import { edited } from "../../../../src/modules/design/rewrite";
import { tokensEdits } from "../../../../src/modules/design/themes";
import { tokensOf } from "../../../../src/modules/design/tokens";

const SHEET = `:root {
  --ink: #10241b; /* --ink: #000; */
  --gap: 8px;
}
[data-theme="sombre"] {
  --ink: #f4f1e8
}
`;
const changed = (css: string, change: Parameters<typeof tokensEdits>[1]) =>
  edited(css, tokensEdits(css, change));
const codeOf = (act: () => unknown) => {
  try {
    act();
    return "ran";
  } catch (error) {
    return error instanceof Error && "code" in error ? error.code : "other";
  }
};

it("DSG-19: puts a value in its theme alone, the rest of the sheet to the letter", () => {
  expect(changed(SHEET, { theme: null, values: { "--ink": "#111111" } })).toBe(
    SHEET.replace("#10241b", "#111111"),
  );
  expect(changed(SHEET, { theme: "sombre", values: { "--ink": "#ffffff" } })).toBe(
    SHEET.replace("#f4f1e8", "#ffffff"),
  );
});

it("DSG-19: a token its theme does not write yet joins the theme's others", () => {
  const css = changed(SHEET, { theme: "sombre", values: { "--gap": "12px" } });
  expect(tokensOf(css).find(({ name }) => name === "--gap")?.themes).toEqual({ sombre: "12px" });
  expect(tokensOf(css).find(({ name }) => name === "--gap")?.value).toBe("8px");
});

it("DSG-19: a theme added from another starts with its values", () => {
  const css = changed(SHEET, { theme: "nuit", from: "sombre", values: {} });
  expect(css.startsWith(SHEET)).toBe(true);
  expect(tokensOf(css).find(({ name }) => name === "--ink")?.themes).toEqual({
    sombre: "#f4f1e8",
    nuit: "#f4f1e8",
  });
  // No theme yet: the colours are what a first one changes.
  const first = changed(":root{--ink:#10241b;--gap:8px}", {
    theme: "nuit",
    from: null,
    values: {},
  });
  expect(tokensOf(first).map(({ themes }) => themes)).toEqual([{ nuit: "#10241b" }, {}]);
});

it("DSG-19: a sheet whose end would swallow the theme is refused, not written", () => {
  expect(
    codeOf(() =>
      changed(":root{--ink:#10241b}\n.a{color:red", { theme: "nuit", from: null, values: {} }),
    ),
  ).toBe("CONFLICT");
  expect(
    codeOf(() =>
      changed(":root{--ink:#10241b}\n/* left", { theme: "nuit", from: null, values: {} }),
    ),
  ).toBe("CONFLICT");
  expect(codeOf(() => changed(SHEET, { theme: "sombre", from: null, values: {} }))).toBe(
    "CONFLICT",
  );
  expect(codeOf(() => changed(SHEET, { theme: "autre", values: { "--ink": "#fff" } }))).toBe(
    "VALIDATION_ERROR",
  );
});

it("DSG-19: a theme is called what the sheet calls it, whatever JavaScript means by it", () => {
  const css = `:root{--ink:#10241b;--sol:#fff}\n[data-theme="constructor"]{--ink:#eee}\n`;
  const next = changed(css, { theme: "constructor", values: { "--sol": "#111" } });
  expect(tokensOf(next).map(({ themes }) => ({ ...themes }))).toEqual([
    { constructor: "#eee" },
    { constructor: "#111" },
  ]);
  const copy = changed(css, { theme: "nuit", from: "constructor", values: { "--sol": "#222" } });
  expect(tokensOf(copy)[0]?.themes.nuit).toBe("#eee");
});

it("DSG-19: writes a theme's own values, never a place's nor another theme's", () => {
  const dark = { theme: "dark", values: { "--ink": "#fff" } };
  const own = ':root{--ink:#111}\n[data-theme="dark"]{--ink:#eee}\n';
  for (const place of [
    '[data-theme="dark"] .card{--ink:#f00}',
    ':root:not([data-theme="dark"]) .note{--ink:#f00}',
    '[data-theme="dark"], .card{--ink:#f00}',
    "@media (prefers-color-scheme: dark){.card{--ink:#f00}}",
    "@media (prefers-color-scheme: dark) and (min-width: 600px){:root{--ink:#f00}}",
  ]) {
    expect(tokensOf(own + place)).toEqual([
      { name: "--ink", value: "#111", themes: { dark: "#eee" }, local: true },
    ]);
    expect(changed(own + place, dark)).toBe(own.replace("#eee", "#fff") + place);
  }
  // Two themes in one block: one is changed after it, the other as it was.
  const both = '[data-theme="dark"],[data-theme="dim"]{--ink:#eee}';
  expect(tokensOf(both)[0]?.themes).toEqual({ dark: "#eee", dim: "#eee" });
  expect(tokensOf(changed(both, dark))[0]?.themes).toEqual({ dark: "#fff", dim: "#eee" });
});

it("DSG-19: knows a theme said in more than one way, and the browser's own", () => {
  const twice = '.dark, [data-theme="dark"]{--ink:#eee}';
  expect(tokensOf(twice)[0]).toMatchObject({ themes: { dark: "#eee" }, local: false });
  const asked = '@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--ink:#eee}}';
  expect(tokensOf(asked)[0]).toMatchObject({ themes: { dark: "#eee" }, local: false });
  const base = ':root, [data-theme="light"]{--ink:#111}';
  expect(tokensOf(base)[0]).toMatchObject({ value: "#111", themes: {}, local: false });
});
