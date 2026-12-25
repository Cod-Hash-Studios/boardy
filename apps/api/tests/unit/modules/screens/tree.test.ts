import { describe, expect, it } from "bun:test";
import type { ScreenTreeNodeDTO } from "@app/types/modules/screens/dto";
import { treeOf } from "../../../../src/modules/screens/tree";
import { worked } from "../../../helpers/work";

/** A tree as text, a line an element. */
const linesOf = (nodes: readonly ScreenTreeNodeDTO[], depth = 0): string[] =>
  nodes.flatMap(({ kind, words, alike, children }) => [
    `${"  ".repeat(depth)}${kind} · ${words}${alike.length ? ` ×${alike.length + 1}` : ""}`,
    ...linesOf(children, depth + 1),
  ]);

describe("a screen's tree, as a person reads it (BRD-54)", () => {
  it("skips the wrappers that add nothing, and says a button by its words", () => {
    const html =
      "<html><head><title>x</title></head><body><div><div><section><div><h1>Offres</h1><button><span>Demander</span> une démo</button></div></section></div></div></body></html>";
    expect(linesOf(treeOf(html))).toEqual([
      "section · Offres",
      "  title · Offres",
      "  button · Demander une démo",
    ]);
  });

  it("puts three blocks alike under one line, and names each", () => {
    const card = (name: string) => `<div><h3>${name}</h3><p>Le détail de ${name}</p></div>`;
    const [cards, ...more] = treeOf(
      `<main>${["Solo", "Équipe", "Agence"].map(card).join("")}<div><h3>Autre</h3></div></main>`,
    );
    expect(more).toEqual([]);
    expect(linesOf(cards?.children ?? [])).toEqual([
      "block · Solo ×3",
      "  title · Solo",
      "  text · Le détail de Solo",
      "title · Autre",
    ]);
    expect(cards?.children[0]?.alike).toEqual([
      { at: 4, words: "Équipe" },
      { at: 7, words: "Agence" },
    ]);
  });

  it("read whole, leaves each of the blocks alike its own line (BRD-55)", () => {
    const [list] = treeOf("<ul><li>A</li><li>B</li><li>C</li></ul>", true);
    expect(list?.children.map((one) => one.words)).toEqual(["A", "B", "C"]);
    // The wrappers skipped still say where an element is, for who moves it back.
    const [first, last] =
      treeOf("<main><div><p>A</p></div><p>B</p></main>", true)[0]?.children ?? [];
    expect(first?.file).toEqual({ size: 1, holder: 1, next: null });
    expect(last?.file).toEqual({ size: 1, holder: 0, next: null });
    expect(list?.file).toEqual({ size: 4, holder: null, next: null });
    expect(list?.children[0]?.file).toEqual({ size: 1, holder: 0, next: 2 });
  });

  it("reads a file of 2 MB nested without end, in a time that grows with its size alone", () => {
    const { work } = worked(() => {
      expect(treeOf("<div>a ".repeat(280_000)).length).toBe(1);
      expect(treeOf(`${"<div>".repeat(200_000)}${"a".repeat(900_000)}`).length).toBe(1);
    });
    expect(work).toBeLessThan(20_000);
  }, 30_000);

  it("reads once whether 512 wrappers only dress their words", () => {
    const { answer, work } = worked(() =>
      treeOf(`${"<b>".repeat(511)}x${"<b>".repeat(660_000)}<p>y</p>`),
    );
    expect(answer.length).toBe(1);
    expect(work).toBeLessThan(4000);
  }, 30_000);

  it("keeps a wrapper something refers to", () => {
    expect(treeOf('<div data-cb-id="k3f9a2"><div><p>Un</p></div></div>')).toMatchObject([
      { at: 0, id: "k3f9a2" },
    ]);
  });
});
