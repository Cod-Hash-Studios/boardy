import { describe, expect, it } from "bun:test";
import { applied } from "../../../../src/modules/proposals/apply";
import { type MixParts, mixed } from "../../../../src/modules/proposals/mix";

/** PRP-18: what a mix takes from each, and what it says it has no place for. */

const page = (body: string) => `<html><head></head><body>${body}</body></html>`;
const HOME = page(
  `<h1 data-cb-id="titre1">Bonjour</h1><section data-cb-id="heros1"><p data-cb-id="phrase">Un mot</p></section>`,
);
const NONE: MixParts = { file: null, layout: [], content: [], mood: {}, block: null };

describe("a mix", () => {
  it("lays one's page, says another's words, wears a third's mood, as one proposal would", () => {
    const made = mixed(HOME, {
      ...NONE,
      layout: [{ id: "heros1", html: `<header data-cb-id="heros1">Neuf</header>` }],
      content: [{ id: "titre1", text: "Bonsoir" }],
      mood: { "--paper": "#000" },
    });
    expect(made.lost).toEqual([]);
    expect(made.html).toContain(">Bonsoir</h1><header");
    expect(made.html).toContain("--paper:#000");
    expect(applied(HOME, made).html).toBe(made.html);
  });

  it("names the words its layout has no place for, and keeps none of them", () => {
    const made = mixed(HOME, {
      ...NONE,
      layout: [{ id: "heros1", html: "<header>Neuf</header>" }],
      content: [
        { id: "phrase", text: "Perdu" },
        { id: "titre1", text: "Gardé" },
      ],
    });
    expect(made.lost).toEqual(["phrase"]);
    expect(made.content.map((one) => one.id)).toEqual(["titre1"]);
    expect(mixed(HOME, { ...NONE, file: page("<h1>x</h1>"), content: made.content }).lost).toEqual([
      "titre1",
    ]);
  });

  it("takes one block over the layout's own, within what the layout replaced, or in its file", () => {
    const block = { id: "phrase", html: `<i data-cb-id="phrase">Bloc</i>` };
    const over = mixed(HOME, { ...NONE, block, layout: [{ id: "phrase", html: "<b>x</b>" }] });
    expect(over.layout).toEqual([block]);
    const within = mixed(HOME, {
      ...NONE,
      block,
      layout: [{ id: "heros1", html: `<header><p data-cb-id="phrase">y</p></header>` }],
    });
    expect([within.lost, within.layout.length]).toEqual([[], 1]);
    expect(within.html).toContain(`<header><i data-cb-id="phrase">Bloc</i></header>`);
    const file = mixed(HOME, { ...NONE, block, file: page(`<p data-cb-id="phrase">z</p>`) });
    expect(file.file).toContain("Bloc");
  });

  it("names the block nothing holds, and what the block takes the place of", () => {
    const block = { id: "heros1", html: "<header>Bloc</header>" };
    expect(
      mixed(HOME, { ...NONE, block, layout: [{ id: "phrase", html: "<b>x</b>" }] }).lost,
    ).toEqual(["phrase"]);
    expect(mixed(HOME, { ...NONE, block, file: page("<p>z</p>") }).lost).toEqual(["heros1"]);
    const gone = mixed(HOME, { ...NONE, block: { id: "absent", html: "<b>x</b>" } });
    expect([gone.lost, gone.layout]).toEqual([["absent"], []]);
  });
});
