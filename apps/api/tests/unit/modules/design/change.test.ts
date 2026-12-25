import { describe, expect, it } from "bun:test";
import { designLineSchema } from "@app/types/modules/design/inputs";
import fc from "fast-check";
import { planOf } from "../../../../src/modules/design/change";
import { declarationsOf } from "../../../../src/modules/design/css";
import {
  edited,
  linkEdit,
  taking,
  tokenEdits,
  unedited,
} from "../../../../src/modules/design/rewrite";
import { surveyOf } from "../../../../src/modules/design/survey";
import { tokensOf } from "../../../../src/modules/design/tokens";
import { valuesOf } from "../../../../src/modules/design/values";
import { SHOP } from "../../../helpers/design";

const INK = { token: "--ink", value: "#10241b", from: ["#0e2219"] } as const;
const LINK = '<link rel="stylesheet" href="variables.css">';

/** The files read, each screen including the parts its tags name. */
function sourcesOf(files: ReadonlyMap<string, string>, css: string | null = null) {
  return {
    files: new Map([...files].map(([path, text]) => [path, { text, sha256: path }])),
    screens: [...files]
      .filter(([path]) => !path.startsWith("parts/"))
      .map(([path, text]) => ({
        path,
        parts: [...text.matchAll(/src="(parts\/[^"]+)"/g)].map(([, part = ""]) => part),
      })),
    beyond: [] as { parts: string[] }[],
    sheet: css === null ? null : { text: css, sha256: "sheet" },
  };
}

type Input = Parameters<typeof designLineSchema.parse>[0];
const plan = (sources: ReturnType<typeof sourcesOf>, ...lines: Input[]) =>
  planOf(
    sources,
    lines.map((line) => designLineSchema.parse(line)),
  );
const after = (
  sources: ReturnType<typeof sourcesOf>,
  { files }: ReturnType<typeof plan>,
  path: string,
) => edited(sources.files.get(path)?.text ?? "", files.get(path) ?? []);

const screen = (head: string, body = "") =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe("DSG-02: tokens put in the files", () => {
  it("replaces the values named and nothing else, and leaves what has an opacity", () => {
    const sources = sourcesOf(SHOP);
    const made = plan(sources, INK);
    expect(after(sources, made, "home.html")).toBe(
      (SHOP.get("home.html") ?? "")
        .replace("<head>", `<head>${LINK}`)
        .replace("color:#10241B", "color:var(--ink)")
        .replace("background:#10241b", "background:var(--ink)"),
    );
    expect(after(sources, made, "cart.html")).toBe(
      (SHOP.get("cart.html") ?? "")
        .replace("<head>", `<head>${LINK}`)
        .replace("color:#0e2219", "color:var(--ink)")
        .replace("background:rgb(16,36,27)", "background:var(--ink)"),
    );
    expect(after(sources, made, "parts/nav.html")).toStartWith('<nav style="color:var(--ink)">');
    expect(made.tokens).toEqual([{ token: "--ink", uses: 5, added: true }]);
    expect(made.skipped).toEqual([]);
    expect(made.sheet).toBe(":root {\n  --ink: #10241b;\n}\n");
  });

  it("replaces two values of one declaration where each stands, and gives them back", () => {
    // A semicolon forgotten: a corner and a colour in one value, the colour read first.
    const page = `<html><head>${LINK}<style>.a { border-radius: 8px\n color: #10241b; }</style></head><body>x</body></html>`;
    const { files } = planOf(
      sourcesOf(new Map([["a.html", page]]), ":root{--ink:#10241b;--radius-8:8px}"),
      [
        { token: "--ink", value: "#10241b", from: [] },
        { token: "--radius-8", value: "8px", from: [] },
      ],
    );
    const edits = files.get("a.html") ?? [];
    const now = edited(page, edits);
    expect(now).toBe(page.replace("8px", "var(--radius-8)").replace("#10241b", "var(--ink)"));
    expect(unedited(now, edits)).toBe(page);
  });

  it("uses a token by the name the sheet gave it, and adds one under a plain name alone", () => {
    const page = `<html><head>${LINK}<style>a{border-radius:8px}</style></head></html>`;
    const line = { token: "--radiusCarte", value: "8px", from: [] };
    const plan = (css: string) => planOf(sourcesOf(new Map([["a.html", page]]), css), [line]);
    expect(plan(":root{--radiusCarte:8px}").tokens).toEqual([
      { token: "--radiusCarte", uses: 1, added: false },
    ]);
    expect(() => plan(":root{}")).toThrow("--radiusCarte");
  });

  it("takes every line of a survey, which then finds the same files said by its tokens", () => {
    const sources = sourcesOf(SHOP);
    const survey = surveyOf(SHOP, []);
    const made = plan(
      sources,
      ...survey.groups.map(({ token, value, values }) => ({
        token,
        value,
        from: values.map((one) => one.value),
      })),
    );
    const now = new Map([...SHOP.keys()].map((path) => [path, after(sources, made, path)]));
    const again = surveyOf(now, tokensOf(made.sheet ?? ""));
    expect(again.groups).toEqual([]);
    expect(made.tokens.reduce((sum, one) => sum + one.uses, 0)).toBe(
      survey.groups.reduce((sum, one) => sum + one.uses - one.translucent, 0),
    );
  });

  it("adds to a sheet at its end, its own text kept, and uses a token it holds already", () => {
    const css = "/* Pomelo */\n:root{--white:#fff}\n";
    const files = new Map([
      ["a.html", screen(`${LINK}<style>p{color:#fff;background:#10241b}</style>`)],
    ]);
    const made = plan(sourcesOf(files, css), INK, {
      kind: "color",
      token: "--white",
      value: "white",
    });
    expect(made.sheet).toBe("/* Pomelo */\n:root{--white:#fff}\n\n:root {\n  --ink: #10241b;\n}\n");
    expect(made.tokens).toEqual([
      { token: "--ink", uses: 1, added: true },
      { token: "--white", uses: 1, added: false },
    ]);
    expect(after(sourcesOf(files, css), made, "a.html")).toBe(
      screen(`${LINK}<style>p{color:var(--white);background:var(--ink)}</style>`),
    );
  });

  it("leaves whole what would look otherwise, and says why", () => {
    const paint = "<style>p{color:#10241b}</style>";
    const cases = [
      [
        "a screen that gives the name a value of its own",
        screen(`${LINK}<style>:root{--ink:red}</style>${paint}`),
        "own_name",
      ],
      [
        "one whose script does",
        screen(`${LINK}${paint}<script>s.setProperty("--ink", v)</script>`),
        "own_name",
      ],
      ["one with no head to load the sheet from", `<p style="color:#10241b">`, "no_head"],
      [
        "one waiting for a name of the sheet it does not load",
        screen(`${paint}<style>b{color:var(--other, red)}</style>`),
        "own_name",
      ],
    ] as const;
    for (const [, html, why] of cases) {
      const made = plan(
        sourcesOf(new Map([["a.html", html]]), ":root{--ink:#10241b;--other:#fff}"),
        INK,
      );
      expect(made).toEqual({
        files: new Map(),
        skipped: [{ path: "a.html", why }],
        tokens: [{ token: "--ink", uses: 0, added: false }],
        sheet: undefined,
      });
    }
    const rules = plan(
      sourcesOf(new Map([["a.html", screen(paint)]]), ":root{--ink:#10241b}body{margin:0}"),
      INK,
    );
    expect(rules.skipped).toEqual([{ path: "a.html", why: "sheet_rules" }]);
  });

  it("changes a part only when every screen showing it is held and can load its tokens", () => {
    const part = `<nav style="color:#10241b"></nav>`;
    const include = `<boardy-part src="parts/nav.html"></boardy-part>`;
    const files = new Map([
      ["a.html", screen("", include)],
      ["b.html", include],
      ["parts/nav.html", part],
    ]);
    expect(plan(sourcesOf(files), INK).skipped).toEqual([
      { path: "parts/nav.html", why: "shown_elsewhere" },
    ]);
    files.delete("b.html");
    expect([...plan(sourcesOf(files), INK).files.keys()].sort()).toEqual([
      "a.html",
      "parts/nav.html",
    ]);
    const shared = { ...sourcesOf(files), beyond: [{ parts: ["parts/nav.html"] }] };
    expect(plan(shared, INK).skipped).toEqual([{ path: "parts/nav.html", why: "shown_elsewhere" }]);
  });

  it("refuses a name held for another value, by the sheet, a theme, a file or another line", () => {
    const files = new Map([["a.html", screen(`<style>p{color:var(--ink)}</style>`)]]);
    const refuses = (css: string | null, ...lines: Input[]) =>
      expect(() => plan(sourcesOf(css === null ? files : SHOP, css), ...lines)).toThrow(
        expect.objectContaining({ code: "CONFLICT" }),
      );
    refuses(null, INK);
    refuses(":root{--ink:#000}", INK);
    refuses(`:root{--ink:#10241b}[data-theme="dark"]{--ink:#fff}`, INK);
    refuses(":root{--ink:#10241b}@media (max-width:600px){:root{--ink:#fff}}", INK);
    refuses(":root{--ink:#10241b}.night{--ink:#fff}", INK);
    refuses(".night{--ink:#fff}", INK);
    refuses("", INK, { token: "--ink", value: "#fff" });
    refuses(":root{--a:red", INK);
  });

  it("refuses a value of another kind, one with an opacity, and one two lines take", () => {
    for (const lines of [
      [{ token: "--a", value: "14px" }],
      [{ token: "--a", value: "#fff8" }],
      [{ token: "--text-a", value: "1rem" }],
      [INK, { token: "--night", value: "#0E2219" }],
    ] as Input[][])
      expect(() => plan(sourcesOf(SHOP), ...lines)).toThrow(
        expect.objectContaining({ code: "VALIDATION_ERROR" }),
      );
  });
});

describe("DSG-03: a change taken back", () => {
  it("gives any file back byte for byte, its declarations never moved meanwhile", () => {
    const piece = fc.constantFrom(
      "<head>",
      "<style>",
      "</style>",
      'style="',
      '"',
      "a{",
      "}",
      ":",
      ";",
      "color:",
      "#fff",
      "white",
      "rgb(255 255 255)",
      "#fff8",
      "border-radius:",
      "font:",
      "8px",
      " ",
      "/*",
      "*/",
      "\\",
      "'",
      "\n",
      "<!--",
      "-->",
      "<p ",
      ">",
      "url(",
      ")",
      "é",
      "-moz-linear-gradient(",
    );
    const tokens = new Map([
      [taking("color", "#ffffff"), "--white"],
      [taking("radius", "8"), "--radius-8"],
      [taking("size", "8"), "--text-8"],
    ]);
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 40 }), (pieces) => {
        const html = pieces.join("");
        const link = linkEdit(html);
        const edits = [...(link ? [link] : []), ...tokenEdits(html, tokens)].sort(
          (a, b) => a.at - b.at,
        );
        const now = edited(html, edits);
        expect(unedited(now, edits)).toBe(html);
        const shape = (text: string) =>
          declarationsOf(text).map(({ property, within }) => [property, within]);
        expect(shape(now)).toEqual(shape(html));
        expect(
          valuesOf(now).filter((one) => one.alpha === 1 && tokens.has(taking(one.kind, one.key))),
        ).toEqual([]);
      }),
      {
        numRuns: 3000,
        examples: [
          // A quote never closed: a browser drops its tag and what follows, the head with it.
          [["<p ", 'style="', "border-radius:", "<head>", "<head>"]],
        ],
      },
    );
  });
});
