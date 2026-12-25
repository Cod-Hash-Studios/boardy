import { describe, expect, it } from "bun:test";
import { askedOf, lackingOf } from "../../../../src/modules/design/bring";
import { declarationsIn } from "../../../../src/modules/design/css";
import { tokensOf } from "../../../../src/modules/design/tokens";

/** The tokens a sheet is given beside its own: a kit's (DSG-21), another board's (DSG-22). */

const THEIRS = `:root{--encre:#111;--accent:#0a0;--pas:8px}\n[data-theme="dark"]{--encre:#eee;--accent:#0f0}\n`;
const given = (css: string, theirs = THEIRS) => {
  const { sheet = "" } = lackingOf(css, tokensOf(theirs));
  expect(sheet.startsWith(css)).toBe(true);
  return sheet;
};
/** What a browser reads under some blocks: they weigh the same, so the last written holds. */
const worth = (css: string, name: string, ...blocks: string[]) =>
  declarationsIn(css)
    .filter((one) => one.property === name && blocks.includes(one.within.join(" ")))
    .at(-1)?.value;
const refusalOf = (css: string, theirs: string) => {
  try {
    lackingOf(css, tokensOf(theirs));
    return "given";
  } catch (error) {
    return error instanceof Error && "code" in error ? error.code : "other";
  }
};

const DARK = '[data-theme="dark"]';

describe("tokens given to a project that has themes", () => {
  it("are worth their own under each theme the two have, several at once", () => {
    const sheet = given(`:root{--papier:#fff}\n${DARK}{--papier:#000}\n`);
    expect(["--encre", "--accent", "--pas"].map((name) => worth(sheet, name, ":root"))).toEqual([
      "#111",
      "#0a0",
      "8px",
    ]);
    expect(worth(sheet, "--encre", ":root", DARK)).toBe("#eee");
    expect(worth(sheet, "--accent", ":root", DARK)).toBe("#0f0");
    expect(worth(sheet, "--papier", ":root", DARK)).toBe("#000");
  });

  it("where one block of its says two themes, and only one is theirs too", () => {
    const sheet = given(`:root{--papier:#fff}\n${DARK},[data-theme="nuit"]{--papier:#000}\n`);
    const encre = tokensOf(sheet).find(({ name }) => name === "--encre");
    expect(encre).toMatchObject({ value: "#111", themes: { dark: "#eee" } });
  });

  it("in each way the project says a theme, the browser's own before those a page wears", () => {
    const sheet = given(
      `:root{--papier:#fff}
[data-theme="light"]{--papier:#fff}
.dark, ${DARK}{--papier:#000}
@media (prefers-color-scheme: dark){:root{--papier:#000}}
`,
    );
    const asked = "@media (prefers-color-scheme: dark) :root";
    const worn = `.dark, ${DARK}`;
    expect(worth(sheet, "--encre", ":root", asked)).toBe("#eee");
    expect(worth(sheet, "--encre", ":root", worn)).toBe("#eee");
    // A page that wears the light one keeps it on a machine set to dark.
    expect(worth(sheet, "--encre", ":root", asked, '[data-theme="light"]')).toBe("#111");
  });

  it("are refused past the themes a sheet is given values for", () => {
    const themed = (name: string) =>
      `:root{${name}:0}${Array.from({ length: 101 }, (_, at) => `[data-theme="t${at}"]{${name}:${at}}`).join("")}`;
    expect(refusalOf(themed("--a"), themed("--b"))).toBe("VALIDATION_ERROR");
  });
});

describe("tokens given to a project that writes some of them its way", () => {
  it("leave one it gives in one place of the page alone there, and hold elsewhere", () => {
    const sheet = given(":root{--papier:#fff}\n.app{--encre:#00f}\n");
    expect(worth(sheet, "--encre", ".app")).toBe("#00f");
    expect(worth(sheet, "--encre", ":root")).toBe("#111");
  });

  it.each([
    ["a layer", "@layer base{:root{--encre:#00f}}"],
    ["a width", "@media (min-width: 600px){:root{--encre:#00f}}"],
  ])("are not written over one it gives the whole page in %s", (_, rule) => {
    const { tokens, sheet, kept } = lackingOf(`${rule}\n`, tokensOf(THEIRS));
    expect(tokens).toEqual(["--accent", "--pas"]);
    expect(worth(sheet ?? "", "--encre", ":root")).toBeUndefined();
    expect(kept).toEqual(["--encre"]);
  });

  it("are told when they stay with another value, and not when it is the same", () => {
    const own = `:root{--encre:#111;--accent:#00f}\n${DARK}{--encre:#eee}\n`;
    expect(lackingOf(own, tokensOf(THEIRS)).kept).toEqual(["--accent"]);
  });
});

it("a value left open is refused, which would swallow what is written after it", () => {
  for (const value of ["[", "]", "([)]", '"a', "\\", 'url(a"b)c")'])
    expect([value, refusalOf(":root{--papier:#fff}", `:root{--a:${value}\n}`)]).toEqual([
      value,
      "CONFLICT",
    ]);
  for (const value of ["#fff", 'url("a)b.png")', "url(a.png)", '"\\201C"', "calc((1px + 2px) * 3)"])
    expect([value, refusalOf(":root{--papier:#fff}", `:root{--a:${value}}`)]).toEqual([
      value,
      "given",
    ]);
  // Under a theme alone too.
  const themed = `:root{--a:#fff}${DARK}{--a:[}`;
  expect(refusalOf(`:root{--b:0}${DARK}{--b:1}`, themed)).toBe("CONFLICT");
});

it("names what a file asks for, and what that is made of unless the project has it", () => {
  const theirs = tokensOf(":root{--a:var(--b);--b:var(--c);--c:1px;--d:2px;--e:3px}");
  const asked = (html: string, held: string[] = []) =>
    askedOf([html], theirs, new Set(held)).map(({ name }) => name);
  expect(asked('<i style="top:var(--a)">')).toEqual(["--a", "--b", "--c"]);
  expect(asked('<i style="top:var(--a)">', ["--b"])).toEqual(["--a", "--b"]);
  expect(asked('<path stroke-width="var(--d)"/><i class="top-[var(--e)]">')).toEqual([
    "--d",
    "--e",
  ]);
});
