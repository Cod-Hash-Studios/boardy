import { describe, expect, it } from "bun:test";
import type { ScreenTreeNodeDTO } from "@app/types/modules/screens/dto";
import {
  followed,
  landsAt,
  mayGo,
  moveTo,
  rowsOf,
  windowOf,
} from "@/modules/boards/components/layer-rows";

type Shape = [name: string, ...children: Shape[]];

/** The tree the API answers for some elements, their places counted as the file writes them. */
function treeOf(shapes: Shape[]): ScreenTreeNodeDTO[] {
  let at = 0;
  const read = (held: Shape[], holder: number | null): ScreenTreeNodeDTO[] => {
    const nodes = held.map(([words, ...children]): ScreenTreeNodeDTO => {
      const own = at++;
      const inside = read(children, own);
      return {
        at: own,
        kind: children.length ? "block" : "text",
        words,
        id: null,
        alike: [],
        children: inside,
        file: { size: at - own, holder, next: null },
      };
    });
    return nodes.map((node, i) => ({
      ...node,
      file: { size: node.file?.size ?? 1, holder, next: nodes[i + 1]?.at ?? null },
    }));
  };
  return read(shapes, null);
}
const every = (nodes: ScreenTreeNodeDTO[]): ScreenTreeNodeDTO[] =>
  nodes.flatMap((node) => [node, ...every(node.children)]);

/** What the API does of a move, on the shapes. */
function moved(shapes: Shape[], edit: { at: number; to: number; where: string }): Shape[] {
  let at = 0;
  let taken: Shape | undefined;
  type Marked = { at: number; name: string; children: Marked[] };
  const mark = ([name, ...children]: Shape): Marked => ({
    at: at++,
    name,
    children: children.map(mark),
  });
  const plain = ({ name, children }: Marked): Shape => [name, ...children.map(plain)];
  const root: Marked = { at: -1, name: "", children: shapes.map(mark) };
  const find = (node: Marked): Marked[] => [node, ...node.children.flatMap(find)];
  const one = find(root).find((node) => node.at === edit.at);
  for (const node of find(root)) node.children = node.children.filter((child) => child !== one);
  if (one) taken = plain(one);
  if (!one || !taken) throw new Error("no such element");
  for (const node of find(root)) {
    if (edit.where === "inside" && node.at === edit.to) node.children.push(one);
    const beside = node.children.findIndex((child) => child.at === edit.to);
    if (edit.where !== "inside" && beside >= 0)
      node.children.splice(edit.where === "before" ? beside : beside + 1, 0, one);
  }
  return root.children.map(plain);
}

const PAGE: Shape[] = [
  ["head", ["logo"], ["menu", ["one"], ["two"]]],
  ["main", ["title"], ["cards", ["a", ["a1"], ["a2"]], ["b"], ["c"]]],
  ["foot"],
];

const kindOf = (kind: string) => (kind === "text" ? "Texte" : "Bloc");
const names = (rows: { node: ScreenTreeNodeDTO }[]) => rows.map((row) => row.node.words);

describe("the layers' lines", () => {
  const tree = treeOf(PAGE);

  it("BRD-55: opens the first levels, then what a person opens or closes", () => {
    expect(names(rowsOf(tree, new Map(), "", kindOf))).toEqual([
      ...["head", "logo", "menu", "one", "two"],
      ...["main", "title", "cards", "a", "b", "c", "foot"],
    ]);
    const main = tree[1]?.at ?? -1;
    expect(names(rowsOf(tree, new Map([[main, false]]), "", kindOf)).slice(-2)).toEqual([
      "main",
      "foot",
    ]);
  });

  it("BRD-55: finds a line by its words, accents aside, or by what it is, folded or not", () => {
    const said = treeOf([["Réserver", ["a", ["b", ["créée"]]]]]);
    const [row] = rowsOf(said, new Map(), "CREE", kindOf);
    expect(row?.node.words).toBe("créée");
    expect(row?.match).toEqual([0, 4]);
    expect(rowsOf(said, new Map(), "texte", kindOf)).toHaveLength(1);
    expect(rowsOf(said, new Map(), "rien", kindOf)).toEqual([]);
  });

  it("BRD-55: draws the lines in view alone, of 2,000", () => {
    const { from, to } = windowOf({ top: 32_000, height: 640 }, 32, 2000);
    expect(from).toBeLessThanOrEqual(1000);
    expect(to).toBeGreaterThanOrEqual(1020);
    expect(to - from).toBeLessThan(50);
  });

  it("BRD-56: a move leaves its element where it says, wherever it goes", () => {
    let tried = 0;
    for (const node of every(tree))
      for (const target of every(tree))
        for (const where of ["before", "after", "inside"] as const) {
          if (!mayGo(node, target)) continue;
          const move = moveTo(node.at, target, where);
          const beside = every(tree).find((one) => one.at === move.to);
          const at = landsAt(move, node, beside?.file?.size ?? 1);
          expect(every(treeOf(moved(PAGE, move)))[at]?.words).toBe(node.words);
          tried++;
        }
    expect(tried).toBeGreaterThan(200);
  });

  it("BRD-56: a pick follows its element in a file changed, and lets go where two say the same", () => {
    const pick = { screenId: "s", sha256: "old", nodes: [{ at: 1, kind: "text", words: "logo" }] };
    const wider = treeOf([["new"], ...PAGE]);
    expect(
      followed(
        { ...pick, nodes: [{ at: 1, kind: "text", words: "logo" }] },
        { sha256: "new", nodes: wider },
      )[0]?.at,
    ).toBe(2);
    const twice = treeOf([["logo"], ...PAGE]);
    expect(
      followed(
        { ...pick, nodes: [{ at: 1, kind: "text", words: "logo" }] },
        { sha256: "new", nodes: twice },
      ),
    ).toEqual([]);
  });
});
