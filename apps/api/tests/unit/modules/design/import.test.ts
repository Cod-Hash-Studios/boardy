import { describe, expect, it } from "bun:test";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { AppError } from "../../../../src/common/errors";
import { declarationsIn } from "../../../../src/modules/design/css";
import { importOf } from "../../../../src/modules/design/import";
import { kitOf } from "../../../../src/modules/design/kits";
import { themeCss, tokensJson } from "../../../../src/modules/design/tailwind";
import { tokensOf } from "../../../../src/modules/design/tokens";
import { worked } from "../../../helpers/work";

const SHEET = `:root {
  --ink: #10241b; /* --ink: #000; */
  --gap: 8px;
}
[data-theme="dark"] {
  --ink: #f4f1e8;
}
.card { color: var(--ink) }
`;
const brought = (css: string, text: string | object, theme: string | null = null) =>
  importOf(css, { text: typeof text === "string" ? text : JSON.stringify(text), theme });
/** Each token of the sheet left, `[value, themes]` by its name. */
const worthIn = (css: string | undefined) =>
  Object.fromEntries(
    tokensOf(css ?? "").map(({ name, value, themes }) => [
      name,
      Object.keys(themes).length > 0 ? [value, themes] : value,
    ]),
  );
const whys = (read: ReturnType<typeof importOf>) =>
  Object.fromEntries(read.ignored.map(({ name, why }) => [name, why]));

describe("DSG-24: a sheet of variables", () => {
  it("adds what the project lacks, changes what it holds, and keeps every other byte", () => {
    const read = brought(
      SHEET,
      `:root { --ink: #111111; --sol: #ffffff; --gap: 8px }
       .dark { --ink: #eeeeee; --sol: #000000 }`,
    );
    expect(read.added.map(({ name, kind }) => [name, kind])).toEqual([["--sol", "color"]]);
    expect(read.changed).toEqual([
      { name: "--ink", kind: "color", theme: null, before: "#10241b", after: "#111111" },
      { name: "--ink", kind: "color", theme: "dark", before: "#f4f1e8", after: "#eeeeee" },
    ]);
    expect([read.ignored, read.same]).toEqual([[], 1]);
    expect(
      read.css?.startsWith(SHEET.replace("#10241b", "#111111").replace("#f4f1e8", "#eeeeee")),
    ).toBe(true);
    expect(worthIn(read.css)).toEqual({
      "--ink": ["#111111", { dark: "#eeeeee" }],
      "--gap": "8px",
      "--sol": ["#ffffff", { dark: "#000000" }],
    });
  });

  it("reads bare declarations, and gives a project without a sheet its own", () => {
    const read = brought("", "--ink: #111; --gap: 8px;");
    expect(worthIn(read.css)).toEqual({ "--ink": "#111", "--gap": "8px" });
    expect(brought(read.css ?? "", "--ink:#111111;--gap:8px").css).toBeUndefined();
  });

  it("takes a list written closer for the list it is", () => {
    const read = brought(
      `:root{--font:"DM Sans",sans-serif;--lift:0 1px 2px rgba(0,0,0,.2),0 4px 8px red}`,
      `--font: "DM Sans", sans-serif; --lift: 0 1px 2px rgba(0, 0, 0, .2), 0 4px 8px red;`,
    );
    expect([read.changed, read.same]).toEqual([[], 2]);
  });

  it("gives the values that name no theme to the one asked for, a new one included", () => {
    const read = brought(SHEET, ":root{--ink:#ddd;--gap:4px}", "nuit");
    expect(worthIn(read.css)).toEqual({
      "--ink": ["#10241b", { dark: "#f4f1e8", nuit: "#ddd" }],
      "--gap": ["8px", { nuit: "4px" }],
    });
  });

  it("says what it leaves and why", () => {
    const read = brought(
      `${SHEET}@layer base { :root { --own: 1px } }`,
      `:root { --logo: url(https://evil.test/a.png); --lost: var(--nowhere); --back: var(--nowhere, #fff);
         --loop: var(--pool); --pool: var(--loop); --own: 2px; --none: initial; ${"--long".padEnd(80, "g")}: 1px }
       @media (min-width: 40em) { :root { --wide: 1px } }
       .card { --place: 1px }
       [data-theme="dark"] { --alone: #fff }`,
    );
    expect(whys(read)).toEqual({
      "--logo": "value",
      "--lost": "reference",
      "--loop": "reference",
      "--pool": "reference",
      "--own": "own",
      "--none": "value",
      ["--long".padEnd(80, "g")]: "name",
      "--wide": "place",
      "--place": "place",
      "--alone": "base",
    });
    expect(read.added.map(({ name }) => name)).toEqual(["--back"]);
  });
});

describe("DSG-24: a Tailwind 4 theme", () => {
  it("reads @theme, its layer and its dark variant, and leaves what only Tailwind knows", () => {
    const read = brought(
      "",
      `@import "tailwindcss";
       @custom-variant dark (&:where(.dark, .dark *));
       @theme inline { --color-*: initial; --color-brand: oklch(0.6 0.1 250); --radius-sm: calc(var(--radius) - 4px);
         --color-faint: --alpha(var(--color-brand) / 20%);
         @keyframes spin { to { transform: rotate(360deg) } } }
       @layer base { :root { --radius: 10px } }
       :root { @variant dark { --color-brand: oklch(0.8 0.1 250) } }`,
    );
    expect(worthIn(read.css)).toEqual({
      "--color-brand": ["oklch(0.6 0.1 250)", { dark: "oklch(0.8 0.1 250)" }],
      "--radius-sm": "calc(var(--radius) - 4px)",
      "--radius": "10px",
    });
    expect(whys(read)).toEqual({ "--color-faint": "value" });
    expect(read.css).not.toMatch(/@import|@theme|tailwindcss/);
  });

  it("knows the project's tokens by the names its own export gives them", () => {
    const { css } = kitOf("plain", "fr");
    const theme = themeCss(css, tokensOf(css));
    const same = brought(css, theme);
    expect([same.css, same.added, same.changed, same.ignored]).toEqual([undefined, [], [], []]);
    const accent = tokensOf(css).find(({ name }) => name === "--accent")?.value ?? "";
    const read = brought(
      css,
      theme.replace(`--color-accent: ${accent}`, "--color-accent: #123456"),
    );
    expect(read.changed.map(({ name, after }) => [name, after])).toEqual([["--accent", "#123456"]]);
    // A theme that only gives a token its Tailwind name says nothing new of it.
    expect(brought(css, "@theme inline { --color-accent: var(--accent) }").css).toBeUndefined();
  });
});

describe("DSG-24: tokens as JSON", () => {
  it("writes each type of the Design Tokens format as CSS does", () => {
    const read = brought("", {
      $description: "Demo",
      Couleur: {
        $type: "color",
        "Vert d'eau": {
          $value: { colorSpace: "srgb", components: [0.2, 0.4, 0.6], hex: "#336699" },
        },
        voile: { $value: { colorSpace: "srgb", components: [0, 0, 0], alpha: 0.5 } },
        large: { $value: { colorSpace: "display-p3", components: [1, 0, "none"] } },
        vif: { $value: { colorSpace: "oklch", components: [0.7, 0.15, 30], alpha: 0.25 } },
        ancien: { $value: "#ff0000" },
        lien: { $value: "{Couleur.Vert d'eau}" },
        marque: { $root: { $value: "#010203" }, fort: { $value: "{Couleur.marque.$root}" } },
      },
      espace: {
        $type: "dimension",
        petit: { $value: { value: 8, unit: "px" } },
        grand: { $value: "2rem" },
      },
      titre: {
        police: { $type: "fontFamily", $value: ["Fira Sans", "sans-serif"] },
        graisse: { $type: "fontWeight", $value: "semi-bold" },
        interligne: { $type: "number", $value: 1.5 },
      },
      mouvement: {
        duree: { $type: "duration", $value: { value: 200, unit: "ms" } },
        courbe: { $type: "cubicBezier", $value: [0.4, 0, 0.2, 1] },
      },
      ombre: {
        $type: "shadow",
        $value: [
          {
            color: "{Couleur.voile}",
            offsetX: { value: 0, unit: "px" },
            offsetY: { value: 2, unit: "px" },
            blur: { value: 4, unit: "px" },
            spread: { value: 0, unit: "px" },
          },
          { inset: true, color: "#0001", offsetX: "0", offsetY: "1px", blur: "2px", spread: "0" },
        ],
      },
    });
    expect(read.ignored).toEqual([]);
    expect(worthIn(read.css)).toEqual({
      "--couleur-vert-d-eau": "#336699",
      "--couleur-voile": "rgb(0 0 0 / 0.5)",
      "--couleur-large": "color(display-p3 1 0 none)",
      "--couleur-vif": "oklch(0.7 0.15 30 / 0.25)",
      "--couleur-ancien": "#ff0000",
      "--couleur-lien": "var(--couleur-vert-d-eau)",
      "--couleur-marque": "#010203",
      "--couleur-marque-fort": "var(--couleur-marque)",
      "--espace-petit": "8px",
      "--espace-grand": "2rem",
      "--titre-police": '"Fira Sans", sans-serif',
      "--titre-graisse": "600",
      "--titre-interligne": "1.5",
      "--mouvement-duree": "200ms",
      "--mouvement-courbe": "cubic-bezier(0.4, 0, 0.2, 1)",
      "--ombre": "0px 2px 4px 0px var(--couleur-voile), inset 0 1px 2px 0 #0001",
    });
  });

  it("gives a length of Figma's its unit, by its scopes or by its name, and a font its quotes", () => {
    const figma = ($type: string, $value: unknown, scopes = ["ALL_SCOPES"]) => ({
      $type,
      $value,
      $extensions: { "com.figma.variableId": "VariableID:1:2", "com.figma.scopes": scopes },
    });
    const read = brought("", {
      radius: { md: figma("number", 12) },
      niveau: { a: figma("number", 24, ["FONT_SIZE"]) },
      opacity: { half: figma("number", 50), "background-hover": figma("number", 0.08) },
      "border opacity": figma("number", 0.5),
      font: { body: figma("string", "Inter Tight") },
      copy: { hello: figma("string", "Bonjour") },
      on: figma("boolean", true),
    });
    expect(worthIn(read.css)).toEqual({
      "--radius-md": "12px",
      "--niveau-a": "24px",
      "--opacity-half": "50",
      "--opacity-background-hover": "0.08",
      "--border-opacity": "0.5",
      "--font-body": '"Inter Tight"',
    });
    expect(whys(read)).toEqual({ "--copy-hello": "type", "--on": "type" });
  });

  it("takes back the project's own JSON, its themes included", () => {
    const { css } = kitOf("paper", "fr");
    const json = tokensJson(tokensOf(css));
    expect(brought(css, json).css).toBeUndefined();
    expect(worthIn(brought("", json).css)).toEqual(worthIn(css));
  });

  it("leaves what one value cannot say, two names that are one, and a name that is none", () => {
    const read = brought("", {
      titre: { $type: "typography", $value: { fontFamily: "Inter", fontSize: "12px" } },
      fondu: { $type: "gradient", $value: [{ color: "#fff", position: 0 }] },
      perdu: { $type: "color", $value: "{nulle.part}" },
      "8": { $type: "color", $value: "#fff" },
      Ink: { $type: "color", $value: "#000" },
      ink: { $type: "color", $value: "#111" },
    });
    expect(read.ignored).toEqual([
      { name: "--8", theme: null, why: "name" },
      { name: "--titre", theme: null, why: "type" },
      { name: "--fondu", theme: null, why: "type" },
      { name: "--ink", theme: null, why: "name" },
      { name: "--perdu", theme: null, why: "reference" },
    ]);
    expect(worthIn(read.css)).toEqual({ "--ink": "#000" });
  });

  it("refuses a text that is no JSON though it opens as one", () => {
    expect(() => brought("", "{ --ink: #000 }")).toThrow(/JSON/);
  });
});

describe("DSG-24: nothing of a file but plain values reaches the sheet", () => {
  const HOSTILE = [
    "url(https://evil.test)",
    "URL( 'https://evil.test' )",
    'src("https://evil.test")',
    "image-set('a.png' 1x)",
    "-webkit-image-set(url(a.png) 1x)",
    "cross-fade(red, blue)",
    "element(#a)",
    "paint(worklet)",
    "attr(data-x)",
    "env(safe-area-inset-top)",
    "expression(alert(1))",
    "javascript:alert(1)",
    '"https://evil.test/a.css"',
    "//evil.test/a.css",
    "red; } body { display: none",
    "red} @import 'https://evil.test'; :root{--a:red",
    "red</style><script>alert(1)</script>",
    "red /* ",
    'red "',
    "u\\72l(https://evil.test)",
    "red !important",
    "@import 'a.css'",
    "calc(1px + (2px)",
    "\u0000red",
    "\ud800",
    "x".repeat(301),
  ];

  it.each(HOSTILE)("%j", (value) => {
    for (const $type of ["color", "dimension", "fontFamily", "fontWeight", undefined])
      expect(brought(SHEET, { a: { $type, $value: value } }).css).toBeUndefined();
    const read = brought(SHEET, `:root { --a: ${value}; }`);
    expect(read.css?.slice(SHEET.length) ?? "").not.toMatch(/[^\s:{};\w-]/);
  });

  it.each(['x"]{}body{display:none}/*', 'x"], *', "a b", "", "x".repeat(101)])(
    "nor by a theme's name: %j",
    (theme) => {
      const ours = (value: string) => ({ kind: "color", value, themes: { [theme]: "#000" } });
      const read = brought(SHEET, { ink: ours("#10241b"), sol: ours("#fff") });
      expect(read.ignored.map(({ name, why }) => [name, why])).toEqual([
        ["--ink", "name"],
        ["--sol", "name"],
      ]);
      expect(read.changed).toEqual([]);
      expect(read.css).toBe(`${SHEET}\n:root {\n  --sol: #fff;\n}\n`);
    },
  );

  it("takes a theme and a token named as an object's own, as any other", () => {
    const text = `{"constructor":{"kind":"color","value":"#fff","themes":{"constructor":"#000"}}}`;
    const { added, css } = brought(SHEET, text);
    expect(added.map(({ name, themes }) => [name, Object.entries(themes)])).toEqual([
      ["--constructor", [["constructor", "#000"]]],
    ]);
    expect(css).toContain(`[data-theme="constructor"] {\n  --constructor: #000;\n}`);
  });

  it("nor in a color's space, a length's unit, a shadow's parts or a name", () => {
    const bad = "px;}@import url(https://evil.test);{";
    const read = brought(SHEET, {
      a: { $type: "color", $value: { colorSpace: bad, components: [0, 0, 0] } },
      b: { $type: "color", $value: { colorSpace: "srgb", components: [bad, 0, 0], hex: bad } },
      c: { $type: "dimension", $value: { value: 1, unit: bad } },
      d: { $type: "shadow", $value: { color: bad, offsetX: bad, offsetY: 0, blur: 0, spread: 0 } },
      e: { $type: "cubicBezier", $value: [bad, 0, 0, 0] },
      f: { $type: "fontFamily", $value: ['a"; } @import "https://evil.test', "b"] },
      "g: red; } @import 'x'; {": { $type: "color", $value: "#fff" },
      ["__proto__"]: { $type: "color", $value: "#fff" },
      constructor: { $type: "color", $value: "#fff" },
    });
    expect(read.added.map(({ name }) => name)).toEqual([
      "--g-red-import-x",
      "--__proto__",
      "--constructor",
    ]);
    expect(read.css).not.toMatch(/evil|@import/);
  });

  it("refuses more values than one import takes, and reads the most it takes soon", () => {
    const many = (count: number, one: (at: number) => string) =>
      `:root{${Array.from({ length: count }, (_, at) => one(at)).join("")}}`;
    expect(() =>
      brought(
        "",
        many(DESIGN_LIMITS.importValues + 1, (at) => `--a${at}:1px;`),
      ),
    ).toThrow(/at most/);
    const chain = many(DESIGN_LIMITS.importValues, (at) => `--a${at}:var(--a${at + 1});`);
    expect(worked(() => brought(SHEET, chain)).work).toBeLessThan(4000);
    const nested = `${'{"a":'.repeat(100_000)}1${"}".repeat(100_000)}`;
    expect(worked(() => brought("", nested)).work).toBeLessThan(4000);
  });
});

/** What a browser gives a page that wears `theme`: the last writing of the heaviest rule. */
function shownIn(css: string | undefined, name: string, theme: string): string | undefined {
  const weighed = declarationsIn(css ?? "").flatMap(({ property, value, within }) => {
    const selectors = within.length === 1 ? (within[0] ?? "").split(",") : [];
    const met = selectors
      .map((one) => one.trim())
      .filter((one) => one === ":root" || one.endsWith(`[data-theme="${theme}"]`));
    if (property !== name || met.length === 0) return [];
    return [{ value, weight: met.some((one) => /^:root./.test(one)) ? 2 : 1 }];
  });
  const heaviest = Math.max(...weighed.map(({ weight }) => weight));
  return weighed.filter(({ weight }) => weight === heaviest).at(-1)?.value;
}

describe("DSG-24: a theme's values hold where a browser reads them", () => {
  it("a light file, then a dark one, each to its theme", () => {
    const light = brought(SHEET, { sol: { $type: "color", $value: "#ffffff" } }).css ?? "";
    const { css } = brought(light, { sol: { $type: "color", $value: "#000000" } }, "dark");
    expect(shownIn(css, "--sol", "dark")).toBe("#000000");
    expect(shownIn(css, "--ink", "dark")).toBe("#f4f1e8");
    // Written once more, it is changed where it now holds.
    const again = brought(css ?? "", "--sol:#010101", "dark").css ?? "";
    expect(shownIn(again, "--sol", "dark")).toBe("#010101");
    expect(again.length).toBe(css?.length ?? 0);
  });

  it("a base value a theme alone was given before it", () => {
    const { css } = brought(`[data-theme="dark"]{--x:#000}`, ":root{--x:#fff}");
    expect(shownIn(css, "--x", "dark")).toBe("#000");
    expect(shownIn(css, "--x", "light")).toBe("#fff");
  });

  it("a heavier rule stays where it stands", () => {
    const sheet = `:root[data-theme="dark"]{--x:#000}\n:root{--x:#fff}\n`;
    expect(brought(sheet, "--x:#111", "dark").css).toBe(sheet.replace("#000", "#111"));
  });

  it("one theme of a block two share is changed alone, whatever else the file brings", () => {
    const sheet = `:root{--ink:#111}\n[data-theme="a"],[data-theme="b"]{--ink:#222}\n`;
    const { css } = brought(sheet, `[data-theme="a"]{--ink:#333} :root{--sol:#fff}`);
    expect([shownIn(css, "--ink", "a"), shownIn(css, "--ink", "b")]).toEqual(["#333", "#222"]);
    expect(shownIn(css, "--sol", "a")).toBe("#fff");
  });

  it("a theme said two ways, a page's and the browser's, has each of its values in both", () => {
    const sheet = `@media (prefers-color-scheme: dark){:root:not([data-theme]){--ink:#eee;--sol:#000}}
[data-theme="dark"]{--ink:#eee}
:root{--ink:#111;--sol:#fff}\n`;
    const { css } = brought(sheet, "--sol:#010101", "dark");
    expect(shownIn(css, "--sol", "dark")).toBe("#010101");
    expect(css).toContain("--ink:#eee;--sol:#010101}}");
  });

  it("a theme the browser asks for, and no other, is given a value later than the page's", () => {
    const sheet = `@media (prefers-color-scheme: dark){:root{--ink:#eee}}\n:root{--ink:#111;--sol:#fff}\n`;
    const { css } = brought(sheet, "--sol:#000", "dark");
    expect(css).toBe(
      `${sheet}\n@media (prefers-color-scheme: dark) {\n:root:not([data-theme]) {\n  --sol: #000;\n}\n}\n`,
    );
  });
});

describe("DSG-24: no token is left made of itself", () => {
  it.each([
    ["through the sheet's own", ":root{--a:var(--b);--b:#fff}", "--b:var(--a)", null],
    ["with a value to fall back on", SHEET, "--ink:var(--ink, #fff)", null],
    ["in its fallback", SHEET, "--ink:var(--gap, var(--ink))", null],
    ["in a theme", SHEET, ".dark{--ink:var(--ink)}", null],
    ["for the theme asked", SHEET, ":root{--ink:var(--ink)}", "dark"],
    [
      "under a theme of the sheet's",
      ":root{--a:#fff;--b:#000}[data-theme=dark]{--a:var(--b)}",
      "--b:var(--a)",
      null,
    ],
  ] as const)("%s", (_, sheet, text, theme) => {
    const { css, ignored } = brought(sheet, text, theme);
    expect(css).toBeUndefined();
    expect(ignored.map(({ why }) => why)).toEqual(["reference"]);
  });

  it("two of a theme's that name each other keep their base values", () => {
    const read = brought("", ":root{--a:#fff;--b:#000}.dark{--a:var(--b);--b:var(--a)}");
    expect(worthIn(read.css)).toEqual({ "--a": "#fff", "--b": "#000" });
    expect(read.ignored.map(({ name, theme }) => [name, theme])).toEqual([
      ["--b", "dark"],
      ["--a", "dark"],
    ]);
  });

  it("one that names a value left is kept where the sheet has another for it", () => {
    for (const text of ["--link:var(--ink);--ink:var(--ink)", "--ink:var(--ink);--link:var(--ink)"])
      expect(worthIn(brought(SHEET, text).css)["--link"]).toBe("var(--ink)");
  });

  it("a fallback no one reads may name what is found nowhere", () => {
    const { ignored, css } = brought(SHEET, "--c:var(--ink, var(--nowhere));--d:var(--lost,)");
    expect([ignored, Object.keys(worthIn(css)).slice(2)]).toEqual([[], ["--c", "--d"]]);
  });
});

describe("DSG-24: all a file says is told", () => {
  it("a name CSS or a project cannot take", () => {
    const text = ":root{--spacing-0\\.5:2px;--été:#fff;--8:8px;--ok:1px}";
    expect(whys(brought(SHEET, text))).toEqual({
      "--spacing-0\\.5": "name",
      "--été": "name",
      "--8": "name",
    });
  });

  it("a mix of the token itself, and the first of two names that are one token of the project's", () => {
    const mixed = "@theme{--color-ink:color-mix(in oklab, var(--ink) 80%, black)}";
    expect(whys(brought(SHEET, mixed))).toEqual({ "--ink": "reference" });
    const twice = brought(SHEET, ":root{--ink:#222222} @theme{--color-ink:#333333}");
    expect(twice.changed.map(({ after }) => after)).toEqual(["#333333"]);
    expect(whys(twice)).toEqual({ "--ink": "name" });
  });

  it("groups too deep or named without end, once each", () => {
    const deep = JSON.parse(`${'{"a":'.repeat(40)}{"$value":"#fff"}${"}".repeat(40)}`);
    const long = { ["b".repeat(5000)]: { one: { $value: 1 }, two: { $value: 2 } } };
    const { ignored } = brought(SHEET, { ...deep, ...long });
    expect(ignored.map(({ name, why }) => [name.slice(0, 5), why])).toEqual([
      ["--a-a", "name"],
      ["--bbb", "name"],
    ]);
  });

  it("a colour wider than a screen's own is not the one it is cut to", () => {
    const read = (before: string, after: string) =>
      brought(`:root{--a:${before}}`, `--a:${after}`).changed.length;
    expect(read("#f54900", "oklch(0.646 0.222 41.116)")).toBe(1);
    expect(read("oklch(0.7 0.4 30)", "oklch(0.7 0.32 30)")).toBe(1);
    expect(read("#FFF", "rgb(255 255 255)")).toBe(0);
  });

  it("a token that names one the file repeats is told as what that one is", () => {
    const { changed } = brought(
      ":root{--brand:#123456;--link:#000}",
      "--brand:#123456;--link:var(--brand)",
    );
    expect(changed.map(({ kind }) => kind)).toEqual(["color"]);
  });

  it("a token that names one of two that are one", () => {
    const read = brought("", {
      Ink: { $value: "#000" },
      ink: { $value: "#111" },
      x: { $value: "{ink}" },
    });
    expect(whys(read)).toEqual({ "--ink": "name", "--x": "reference" });
  });
});

describe("DSG-24: no file holds the API", () => {
  const { importBytes, importValues } = DESIGN_LIMITS;
  const fill = (count: number, one: (at: number) => string) =>
    Array.from({ length: count }, (_, at) => one(at)).join("");

  it.each([
    [
      "a group's endless name",
      () => {
        const tokens = fill(importValues - 1, (at) => `"a${at}":{"$value":1},`);
        return ["", `{"${"A".repeat(900_000)}":{${tokens}"z":{"$value":1}}}`];
      },
    ],
    [
      "a selector's endless list, around each block",
      () => ["", `${"a,".repeat(470_000)}b{${fill(importValues - 10, () => "c{--x:1}")}}`],
    ],
    [
      "that list alone",
      () => ["", `${"a,".repeat(470_000)}b{${fill(importValues - 10, () => ":root{--x:1}")}}`],
    ],
    [
      "a theme said in as many ways as the sheet holds",
      () => [
        fill(
          4000,
          (at) => `[${" ".repeat(at % 20)}data-theme${" ".repeat(at / 20)}=dark]{--a:1px}`,
        ),
        `:root{${fill(1900, (at) => `--b${at}:1px;`)}}.dark{${fill(1900, (at) => `--b${at}:2px;`)}}`,
      ],
    ],
    [
      "as many tokens in a ring as themes to follow them in",
      () => [
        fill(4000, (at) => `[data-theme=t${at}]{--a:1px}`),
        `:root{${fill(importValues, (at) => `--b${at}:var(--b${(at + 1) % importValues});`)}}`,
      ],
    ],
  ] as const)("%s", (_, of) => {
    const [sheet = "", text = ""] = of();
    expect(text.length).toBeLessThan(importBytes);
    const { work } = worked(() => {
      try {
        return importOf(sheet, { text, theme: null });
      } catch (error) {
        // Refused is an answer too.
        if (!(error instanceof AppError)) throw error;
        return null;
      }
    });
    expect(work).toBeLessThan(4000);
  });
});
