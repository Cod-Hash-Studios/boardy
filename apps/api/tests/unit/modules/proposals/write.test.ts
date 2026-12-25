import { describe, expect, it } from "bun:test";
import { drafted } from "../../../../src/modules/proposals/write";
import { worked } from "../../../helpers/work";

/** PRP-02: what a proposal as it is sent makes of a screen's file. */
describe("a proposal drafted", () => {
  const rows = (count: number) =>
    Array.from({ length: count }, (_, at) => `<div id="e${at}"><p>Mot ${at}</p><b>x</b></div>`);
  const page = (count: number) => `<html><body>${rows(count).join("")}</body></html>`;

  it("replaces each element it names, keeping the ids of those that stood in it alone", () => {
    const html = `<html><body><div id="a" data-cb-id="aaaaaa"><p data-cb-id="bbbbbb">un</p></div><p data-cb-id="cccccc">deux</p></body></html>`;
    const made = `<div><i data-cb-id="bbbbbb">un</i><i data-cb-id="cccccc">deux</i></div>`;
    const { layout } = drafted("a.html", html, {
      layout: [{ element: "#a", html: made }],
      content: [],
    });
    expect(layout).toEqual([
      {
        id: "aaaaaa",
        html: `<div data-cb-id="aaaaaa"><i data-cb-id="bbbbbb">un</i><i>deux</i></div>`,
      },
    ]);
  });

  it("names the selector that finds none, several, or is none", () => {
    const sent = (element: string) => () =>
      drafted("a.html", page(3), {
        layout: [],
        content: [{ element, text: "a" }],
      });
    expect(sent("#none")).toThrow("#none finds 0 elements in a.html");
    expect(sent("p")).toThrow("p finds 3 elements in a.html");
    expect(sent("p:::")).toThrow("p::: is no selector read here");
  });

  it("finds an element by what holds it, as a page's own style would", () => {
    const html = `<html><body><main class="a b"><section><p>un</p><div><p class="sm:w-[1px]">deux</p></div></section></main><p title="a > b, c">trois</p></body></html>`;
    const place = (element: string) =>
      drafted("a.html", html, { layout: [], content: [{ element, text: "x" }] }).elements[0]?.words;
    expect(place("main > section > p")).toBe("un");
    expect(place("main.a.b  div>p")).toBe("deux");
    expect(place("body div p, main div > p")).toBe("deux");
    expect(place("section .sm\\:w-\\[1px\\]")).toBe("deux");
    expect(place('body > [title="a > b, c"]')).toBe("trois");
    expect(() => place("main p")).toThrow("main p finds 2 elements in a.html");
    expect(() => place("section > section p")).toThrow("finds 0 elements");
    for (const none of ["p + p", "p ~ p", "> p", "main >", "p,,p", "p,", "p:has(a)"])
      expect(() => place(none)).toThrow("is no selector read here");
    expect(place('p[title]:not([title=":first-child"])')).toBe("trois");
  });

  it("counts no place among others, which an item left open would shift", () => {
    // The second to a person is "Deux"; the runtime's rewriter finds "Trois".
    const html = "<ul><li>Un<li><b>Deux</b><li>Trois</li></ul>";
    for (const element of [
      "li:nth-child(2)",
      "li:NTH-of-type(2)",
      "li:\\6eth-child(2)",
      "b:first-child",
    ])
      expect(() =>
        drafted("a.html", html, { layout: [], content: [{ element, text: "x" }] }),
      ).toThrow("is no selector read here");
  });

  it("reads a large file once, however many elements it changes", () => {
    const html = page(45_000);
    const layout = Array.from({ length: 100 }, (_, at) => ({
      element: `#e${at * 9}`,
      html: "<div>neuf</div>",
    }));
    const { answer, work } = worked(() => drafted("a.html", html, { layout, content: [] }));
    expect(answer.layout).toHaveLength(100);
    // Once for each element, 13 s on the same machine that takes 0.3 s.
    expect(work).toBeLessThan(5_000);
  }, 60_000);
});
