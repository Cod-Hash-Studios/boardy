import { describe, expect, it } from "bun:test";
import { moodSchema } from "@app/types/modules/proposals/inputs";
import fc from "fast-check";
import { applied, shownOn } from "../../../../src/modules/proposals/apply";
import { elementsOf } from "../../../../src/modules/screens/elements";

/** `docs/decisions/0035`: a proposal put on a file, layout, content, mood, nothing lost in silence. */

const page = (body: string) =>
  `<!doctype html><html><head><title>Accueil</title><style>:root{--paper:#fff}</style></head><body>${body}</body></html>`;
const HOME = page(
  `<h1 data-cb-id="titre1">Bonjour</h1><section data-cb-id="heros1"><p data-cb-id="phrase">Un mot</p></section><img data-cb-id="image1" src="a.png"><a data-cb-id="lien01">Voir <b>tout</b></a>`,
);
const NONE = { layout: [], content: [], mood: {} };
const IDS = ["titre1", "heros1", "phrase", "image1", "lien01"];

describe("a proposal applied", () => {
  it("replaces elements, then sets words and images, then says its mood last", () => {
    expect(
      applied(HOME, {
        layout: [
          {
            id: "heros1",
            html: `<header data-cb-id="heros1"><p data-cb-id="phrase">x</p></header>`,
          },
        ],
        content: [
          { id: "phrase", text: "Deux <mots>" },
          { id: "image1", src: "b.png" },
        ],
        mood: { "--paper": "#000" },
      }),
    ).toEqual({
      html: page(
        `<h1 data-cb-id="titre1">Bonjour</h1><header data-cb-id="heros1"><p data-cb-id="phrase">Deux &lt;mots&gt;</p></header><img data-cb-id="image1" src="b.png"><a data-cb-id="lien01">Voir <b>tout</b></a><style data-cb-mood>:root{--paper:#000;}</style>`,
      ),
      lost: [],
    });
  });

  it("is the file byte for byte when it changes nothing", () => {
    expect(applied(HOME, NONE)).toEqual({ html: HOME, lost: [] });
  });

  it("names what it cannot change: gone, inside what it replaces, holding others, no image", () => {
    const { html, lost } = applied(HOME, {
      layout: [
        { id: "heros1", html: "<i>1</i>" },
        { id: "phrase", html: "<i>2</i>" },
        { id: "absent", html: "<i>3</i>" },
      ],
      content: [
        { id: "lien01", text: "Voir" },
        { id: "titre1", src: "c.png" },
      ],
      mood: {},
    });
    expect(lost.sort()).toEqual(["absent", "lien01", "phrase", "titre1"]);
    expect(html).toContain("<i>1</i>");
    expect(html).toContain("Voir <b>tout</b>");
  });

  it("takes no neighbour along with an element its file leaves open", () => {
    const html = page(`<ul><li data-cb-id="aaaaaa">un<li>deux</ul><p>fin</p>`);
    for (const change of [
      { layout: [{ id: "aaaaaa", html: "<li>1" }], content: [] },
      { layout: [], content: [{ id: "aaaaaa", text: "1" }] },
    ])
      expect(applied(html, { ...change, mood: {} })).toEqual({ html, lost: ["aaaaaa"] });
  });

  it("says a mood in one block, a former one's variables kept, one rewritten by hand left", () => {
    const once = applied(HOME, { ...NONE, mood: { "--paper": "#000", "--ink": "#fff" } }).html;
    const twice = applied(once, { ...NONE, mood: { "--ink": "red" } }).html;
    expect(twice).toEndWith(
      `<style data-cb-mood>:root{--paper:#000;--ink:red;}</style></body></html>`,
    );
    expect(twice.split("data-cb-mood")).toHaveLength(2);
    const byHand = page(`<style data-cb-mood>:root { --ink: blue }</style>`);
    expect(applied(byHand, { ...NONE, mood: { "--ink": "red" } }).html).toBe(
      byHand.replace("</body>", `<style data-cb-mood>:root{--ink:red;}</style></body>`),
    );
    expect(applied("<p>x", { ...NONE, mood: { "--ink": "red" } }).html).toBe(
      `<p>x<style data-cb-mood>:root{--ink:red;}</style>`,
    );
  });

  it("shows on its own base once the screen lost an element of it", async () => {
    const difference = { ...NONE, layout: [{ id: "heros1", html: "<i>neuf</i>" }] };
    const live = page(`<h1 data-cb-id="titre1">Salut</h1>`);
    expect(await shownOn(live, async () => HOME, difference)).toEqual({
      html: applied(HOME, difference).html,
      lost: ["heros1"],
      on: "base",
    });
    const kept = HOME.replace("Bonjour", "Salut");
    expect(await shownOn(kept, async () => HOME, difference)).toEqual({
      ...applied(kept, difference),
      on: "screen",
    });
  });

  const words = fc.string({ unit: fc.constantFrom(..."<>&\"'/= abé-!;{}") });
  const id = fc.constantFrom(...IDS, "absent");
  const escaped = (text: string) =>
    text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  it("brings no element with its words, and none out of what it does not name", () => {
    const tags = elementsOf(HOME).elements.map((element) => element.tag);
    fc.assert(
      fc.property(fc.uniqueArray(fc.tuple(id, words), { selector: ([one]) => one }), (said) => {
        const content = said.map(([one, text]) => ({ id: one, text }));
        const { html, lost } = applied(HOME, { ...NONE, content });
        expect(elementsOf(html).elements.map((element) => element.tag)).toEqual(tags);
        for (const { id: one, text } of content) {
          const changes = ["titre1", "phrase"].includes(one);
          expect(lost.includes(one)).toBe(!changes);
          if (changes) expect(html).toContain(`data-cb-id="${one}">${escaped(text)}</`);
        }
      }),
    );
  });

  it("says each id it names lost, or changes it: never neither", () => {
    fc.assert(
      fc.property(fc.uniqueArray(id), (ids) => {
        const layout = ids.map((one) => ({ id: one, html: `<u>${one}</u>` }));
        const { html, lost } = applied(HOME, { ...NONE, layout });
        for (const one of ids) expect(html.includes(`<u>${one}</u>`)).toBe(!lost.includes(one));
        for (const one of IDS)
          if (!ids.includes(one) && !(one === "phrase" && ids.includes("heros1")))
            expect(html).toContain(`data-cb-id="${one}"`);
      }),
    );
  });

  it("refuses a mood's value that leaves a bracket or a string open", () => {
    const taken = (value: string) => moodSchema.safeParse({ "--ink": value }).success;
    expect(["(", "(]", "[)", "a(b]c", ")(", "'", "\"a'"].filter(taken)).toEqual([]);
    // An address a quote ends early, a name that ends as an address does.
    expect(['url(a"b)c")', 'url(0")")', "x-url([a)", "#url([a)"].filter(taken)).toEqual([]);
    // A blank of JavaScript's that is none of CSS's.
    expect(["\u00a0", "\u202f", "\u3000"].filter((one) => taken(`url(${one}"a)b")`))).toEqual([]);
    const whole = [
      "x-url([a])",
      "calc((1px + 2px) * 2)",
      "[full] 1fr",
      "'a(b'",
      "url(assets/a.png)",
    ];
    expect(whole.filter(taken)).toEqual(whole);
  });

  it("holds a mood's values in their block, whatever passes its door", () => {
    fc.assert(
      fc.property(words, (value) => {
        const read = moodSchema.safeParse({ "--ink": value });
        if (!read.success) return;
        const { html } = applied(HOME, { ...NONE, mood: read.data });
        const css = html.slice(html.indexOf("data-cb-mood>") + 13, html.lastIndexOf("</style>"));
        expect(css).toBe(`:root{--ink:${value.trim()};}`);
        expect(css.match(/[{};<]/g)).toEqual(["{", ";", "}"]);
      }),
    );
  });
});
