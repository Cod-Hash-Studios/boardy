import { describe, expect, it } from "bun:test";
import { applied } from "../../../../src/modules/proposals/apply";
import { mixed } from "../../../../src/modules/proposals/mix";
import { drafted } from "../../../../src/modules/proposals/write";
import { worked } from "../../../helpers/work";

/** A screen is untrusted, and one process reads them all: a proposal on it costs what its length does. */

/** Read long before one that costs the square of its length would be. */
const SOON = 4000;
const took = (run: () => unknown) => worked(run).work;
const COUNT = 40_000;
const nested = `<body>${"<b>".repeat(COUNT)}</body>`;
const named = `<body>${Array.from({ length: COUNT }, (_, at) => `<b data-cb-id="n${at}">`).join("")}</body>`;
const last = { id: `n${COUNT - 1}`, html: "<i>x</i>" };

describe("a screen written to be slow to propose on", () => {
  it.each([
    ["elements one in another", nested],
    ["elements one in another, each named", named],
  ])("%s", (_, html) => {
    const mood = { "--paper": "#000" };
    const said = { id: "n0", text: "x" };
    expect(took(() => applied(html, { layout: [last], content: [said], mood }))).toBeLessThan(SOON);
    const parts = { file: null, layout: [last], content: [], mood, block: { ...last, id: "n1" } };
    expect(took(() => mixed(html, parts))).toBeLessThan(SOON);
  });
});

describe("a proposal whose elements are slow to find", () => {
  const many = (one: (at: number) => string) => Array.from({ length: 200 }, (_, at) => one(at));
  const deep = (depth: number) => `<main><p id="x">y</p></main>${"<a>".repeat(depth)}`;
  const list = (count: number, one: (at: number) => string) =>
    Array.from({ length: count }, (_, at) => one(at)).join();
  it.each([
    ["one in another, few signs in a small file", deep(30), ["a a a a a a a a a a a a a a a"]],
    ["one in another, deeper", deep(1600), ["a a a"]],
    ["one in another, and a child", deep(280_000), ["a a > a a > a a", "a a a a a"]],
    ["each of them, many times", deep(280_000), many((at) => `a:not(b${at})`)],
    ["none, asked at length", deep(280_000), many((at) => `a${":not(b)".repeat(24)}.z${at}`)],
    [
      "each of them, by each item of a list",
      deep(400_000),
      many((at) => `${"a,".repeat(97)}b${at}`),
    ],
    [
      "none, held by each of them time after time",
      "<p>".repeat(660_000),
      many((at) => `${"p b,".repeat(48)}b${at}`),
    ],
    [
      "a text sought in one long attribute",
      `<p a="${"a".repeat(1_900_000)}">`,
      many((at) => list(18, (item) => `[a*=a${(at * 18 + item).toString(36)}]`)),
    ],
    [
      "a text sought in one long attribute given twice, by a name spelled at length",
      `<p a="${"a".repeat(1_900_000)}" a="">`,
      many((at) => list(18, (item) => `[\\61 *=a${(at * 18 + item).toString(36)}]`)),
    ],
    [
      "a class sought among very many",
      `<p class="${"a ".repeat(950_000)}">`,
      many((at) => list(33, (item) => `.b${(at * 33 + item).toString(36)}`)),
    ],
    [
      "a name sought among very many",
      `<p ${"a ".repeat(950_000)}>`,
      many((at) => list(25, (item) => `[z=b${(at * 25 + item).toString(36)}]`)),
    ],
  ])("%s", (_, html, selectors) => {
    const content = selectors.map((element) => ({ element, text: "z" }));
    const read = took(() =>
      expect(() => drafted("a.html", html, { layout: [], content })).toThrow(/a\.html/),
    );
    expect(read).toBeLessThan(SOON);
  });

  it("a file that is mostly a picture and a script, each of 200 found by its class", () => {
    const cards = many((at) => `<article class="card card-${at} p-4"><h2>T</h2></article>`);
    const html = `<main><img src="data:image/png;base64,${"iVBORw0KGgo".repeat(82_000)}">${cards.join("")}<script>${"go();".repeat(180_000)}</script></main>`;
    const content = many((at) => `[class*="card-${at} "] > h2`).map((element) => ({
      element,
      text: "z",
    }));
    const read = took(() =>
      expect(drafted("a.html", html, { layout: [], content }).content).toHaveLength(200),
    );
    expect(read).toBeLessThan(SOON);
  });

  it("a file as large as one may be, each of 200 found by its id", () => {
    const html = `<main>${Array.from({ length: 15_000 }, (_, at) => `<p data-cb-id="n${at}" class="${"flex gap-2 ".repeat(9)}">x</p>`).join("")}</main>`;
    expect(html.length).toBeGreaterThan(1_900_000);
    const content = many((at) => ({ element: `[data-cb-id="n${at * 70}"]`, text: "z" }) as never);
    expect(drafted("a.html", html, { layout: [], content: content as never }).content).toHaveLength(
      200,
    );
  });
});
