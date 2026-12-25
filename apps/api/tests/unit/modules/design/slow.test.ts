import { describe, expect, it } from "bun:test";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { lackingOf } from "../../../../src/modules/design/bring";
import { heldBy } from "../../../../src/modules/design/check";
import { reactOf } from "../../../../src/modules/design/react";
import { type Asked, keepStanding } from "../../../../src/modules/design/standing";
import { tokensEdits } from "../../../../src/modules/design/themes";
import { saidIn } from "../../../../src/modules/design/token-files";
import { kindsOf, sayingsOf, tokensOf } from "../../../../src/modules/design/tokens";
import { worked } from "../../../helpers/work";

/** Files are untrusted, and one process reads them all: each costs about what its length does. */

const react = (body: string, parts: Record<string, string> = {}) =>
  reactOf({ path: "home.html", html: body, css: "", parts: new Map(Object.entries(parts)) });
const many = (count: number, one: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => one(index)).join("");
const named = (index: number) => index.toString(36).padStart(4, "a");
const color = (index: number) => `#${((index * 7919) % 0xffffff).toString(16).padStart(6, "0")}`;

/** Read, or refused, long before one that costs the square of its length would be. */
const SOON = 4000;
const took = (run: () => unknown) =>
  worked(() => {
    try {
      run();
    } catch (error) {
      if (!/too large|at most|too many ways/.test(String(error))) throw error;
    }
  }).work;

describe("a sheet written to be slow to read", () => {
  it.each([
    ["addresses never closed", `a{b:${"url(a ".repeat(42_000)}`],
    ["a long selector and many values", `:root${",a".repeat(60_000)}{${"--a:b;".repeat(20_000)}}`],
    ["blocks one in another", `${"a{".repeat(60_000)}${"b:c;".repeat(30_000)}`],
  ])("%s", (_, css) => expect(took(() => tokensOf(css))).toBeLessThan(SOON));

  /** One block that says many themes, each of its tokens then worth something under each. */
  const listed = (themes: number, tokens: number) =>
    `${Array.from({ length: themes }, (_, at) => `[data-theme=${at.toString(36)}]`).join()}{${many(tokens, (at) => `--a${at}:0;`)}}`;

  it("many themes said at once, for as many tokens", () => {
    Bun.gc(true);
    const before = process.memoryUsage().rss;
    expect(tokensOf(listed(DESIGN_LIMITS.themesAtOnce, 28_000))).toHaveLength(28_000);
    // Past as many themes, a place of the page: none of its tokens holds everywhere.
    expect(tokensOf(listed(4000, 8000))).toEqual([]);
    expect(process.memoryUsage().rss - before).toBeLessThan(300_000_000);
  });

  it("many themes said at once, each looked for", () => {
    expect(took(() => sayingsOf(listed(14_000, 1)))).toBeLessThan(SOON);
  });

  it("tokens that name each other to the last", () => {
    const css = `:root{${many(12_000, (index) => `--a${index}:var(--a${index + 1});`)}}`;
    expect(kindsOf(tokensOf(css)).size).toBe(12_000);
  });

  it("as many colours in a file as in the sheet", () => {
    const tokens = tokensOf(`:root{${many(12_000, (index) => `--c${index}:${color(index)};`)}}`);
    const html = `<style>${many(60_000, (index) => `a{color:${color(index + 12_000)}}`)}</style>`;
    expect(took(() => heldBy(html, tokens))).toBeLessThan(SOON);
  });
});

describe("tokens brought to a sheet written to be slow to add to", () => {
  const themed = (count: number, name: string) =>
    `:root{${name}:0}${many(count, (at) => `[data-theme="t${at}"]{${name}:1}`)}`;
  const DARK = "@media (prefers-color-scheme:dark){:root{";

  it.each([
    ["thousands of themes", themed(4000, "--a"), themed(4000, "--b")],
    [
      "many themes, and many tokens the browser's own changes",
      `${themed(99, "--a")}${DARK}--a:1}}`,
      `:root{${many(8000, (at) => `--b${at}:0;`)}}${DARK}${many(8000, (at) => `--b${at}:1;`)}}}`,
    ],
    [
      "one theme said in thousands of ways",
      `:root{--a:0}${many(4000, (at) => `@media (prefers-color-scheme:dark){:root:not([data-theme="t${at}"]){--a:1}}`)}`,
      `:root{${many(4000, (at) => `--b${at}:0;`)}}[data-theme="dark"]{${many(4000, (at) => `--b${at}:1;`)}}`,
    ],
    ["blanks in an address", ":root{--a:0}", `:root{--b:url(${" ".repeat(250_000)}"x")}`],
  ])("%s", (_, css, theirs) =>
    expect(took(() => lackingOf(css, tokensOf(theirs)))).toBeLessThan(SOON),
  );
});

describe("tokens written to be slow to change or to import", () => {
  it("a token that thousands of themes alone have", () => {
    const css = many(6000, (at) => `[data-theme="t${at}"]{--a:0}`);
    const change = () => tokensEdits(css, { theme: null, values: { "--a": "1" } });
    expect(took(change)).toBeLessThan(SOON);
    expect(change).toThrow("themes at most");
  });

  it("groups one in another by the name that adds nothing to a path", () => {
    const text = `${'{"$root":'.repeat(100_000)}{}${"}".repeat(100_000)}`;
    expect(saidIn(text)).toEqual([{ name: "--", theme: null, why: "name" }]);
  });

  it("a chain of tokens that each call its first again", () => {
    const chain = (at: number) => `${"var(--t0) ".repeat(20)}var(--t${(at + 1) % 4000})`;
    const asked: Asked = new Map(
      Array.from({ length: 4000 }, (_, at) => [`--t${at}`, new Map([[null, chain(at)]])]),
    );
    expect(took(() => keepStanding(asked, new Map(), () => {}))).toBeLessThan(SOON);
  });
});

describe("a screen written to be slow to give as code", () => {
  const styled = (css: string, body = "<a>x</a>") => `<body><style>${css}</style>${body}</body>`;

  it.each([
    ["blanks in a value", styled(`a{color:a${" ".repeat(200_000)}b}`)],
    ["commas in a selector", styled(`a${",".repeat(200_000)}{color:red}`)],
    [
      "one style on every element",
      styled(`a{${many(20_000, (index) => `--${named(index)}:1;`)}}`, "<a>x</a>".repeat(20_000)),
    ],
    [
      "a long value on every element",
      styled(`a{background:${"x".repeat(200_000)}}`, "<a>x</a>".repeat(20_000)),
    ],
    [
      "a list and a block, both long",
      styled(`a${",a".repeat(60_000)}{${"top:1px;".repeat(20_000)}}`),
    ],
    ["everything, many times", styled(`${"*,".repeat(60_000)}*{${"top:1px;".repeat(20_000)}}`)],
    [
      "one style that takes back many",
      `<body><p style="${many(20_000, (index) => `--${named(index)}:1;border:1px;`)}">x</p></body>`,
    ],
    ["elements one in another", `<body>${"<b>".repeat(60_000)}</body>`],
    [
      "many names for one component",
      `<body>${many(8000, (index) => `<cb-${[...index.toString(2).padStart(13, "0")].map((bit) => (bit === "1" ? "a--" : "a-")).join("")}b>x`)}</body>`,
    ],
  ])("%s", (_, html) => expect(took(() => react(html))).toBeLessThan(SOON));

  it("levels of slots, each read once", () => {
    const level = '<cb-a><i slot="x">';
    const html = `<body>${level.repeat(24)}w${"</i></cb-a>".repeat(24)}</body>`;
    expect(
      took(() => react(html, { "parts/a.html": '<b><slot name="x"></slot></b>' })),
    ).toBeLessThan(SOON);
  });
});
