import type { ScreenTreeNodeDTO } from "@app/types/modules/screens/dto";
import { elementsOf, type FileElement, type FileElements, sizesOf } from "./elements";
import { ID_ATTRIBUTE } from "./ids";
import { HIDDEN_ATTRIBUTE, LOCKED_ATTRIBUTE, NAME_ATTRIBUTE } from "./layers";
import { nameOf, saidWhole } from "./names";

/**
 * A screen's file as a person reads it: its elements by their names, a wrapper that adds nothing
 * skipped for what it holds, and the blocks that follow one another alike under one line.
 */

/** Never seen, or no line of its own: the page itself, what it loads, what a text is broken with. */
const UNSEEN = new Set(
  "html head body title meta link base style script template noscript br wbr source track col colgroup param".split(
    " ",
  ),
);
/** A run of fewer alike is as short said whole. */
const ALIKE = 3;

type Node = ScreenTreeNodeDTO;

/** What makes two blocks alike: what they are and hold, whatever they say. */
const shapeOf = (node: Node): string => {
  const known = shapes.get(node);
  if (known !== undefined) return known;
  const shape = `${node.kind}${node.hidden ? "-" : ""}${node.locked ? "=" : ""}:${Bun.hash(node.children.map(shapeOf).join())}`;
  shapes.set(node, shape);
  return shape;
};
const shapes = new WeakMap<Node, string>();
/** The lines a person or a remark singled out: a wrapper among them is no longer skipped. */
const kept = new WeakSet<Node>();

/** Each run of siblings alike becomes its first, which says how many it stands for. */
function grouped(nodes: readonly Node[]): Node[] {
  const runs: { shape: string; nodes: Node[] }[] = [];
  for (const node of nodes) {
    const shape = shapeOf(node);
    const last = runs.at(-1);
    if (last?.shape === shape) last.nodes.push(node);
    else runs.push({ shape, nodes: [node] });
  }
  return runs.flatMap((run) => {
    const [first] = run.nodes;
    if (!first || run.nodes.length < ALIKE) return run.nodes;
    return [{ ...first, alike: run.nodes.slice(1).map(({ at, words }) => ({ at, words })) }];
  });
}

/** The lines of a file; `whole` leaves the blocks alike each on its own, and says where each is held. */
export function treeOf(html: string, whole = false): Node[] {
  const file = elementsOf(html);
  const under = new Map<number | null, FileElement[]>();
  for (const element of file.elements) {
    const held = under.get(element.parent);
    if (held) held.push(element);
    else under.set(element.parent, [element]);
  }
  const placeOf = whole ? placesIn(file) : null;
  const inside = (parent: number | null): Node[] => {
    const held = (under.get(parent) ?? []).flatMap((element) =>
      lines(file, element, inside).map((node) =>
        placeOf && !node.file ? { ...node, file: placeOf(node.at) } : node,
      ),
    );
    return whole ? held : grouped(held);
  };
  return inside(null);
}

/** Where a file holds each of its elements. */
function placesIn(file: FileElements): (at: number) => NonNullable<Node["file"]> {
  const { elements } = file;
  const sizes = sizesOf(file);
  return (at) => {
    const [size, holder] = [sizes[at] ?? 1, elements[at]?.parent ?? null];
    const after = elements[at + size];
    return { size, holder, next: after && after.parent === holder ? after.at : null };
  };
}

/** The lines an element is read as: its own, or those of what it holds when it says nothing more. */
function lines(
  file: FileElements,
  element: FileElement,
  inside: (parent: number | null) => Node[],
): Node[] {
  if (UNSEEN.has(element.tag))
    return element.tag === "html" || element.tag === "body" ? inside(element.at) : [];
  const { kind, words } = nameOf(file, element);
  const held = saidWhole(kind) ? [] : inside(element.at);
  const [only] = held;
  // A block alone in what holds it is the same thing to a person.
  const children =
    only && held.length === 1 && only.kind === "block" && !kept.has(only) && only.alike.length === 0
      ? only.children
      : held;
  const id = element.attributes.get(ID_ATTRIBUTE) ?? null;
  const node: Node = { at: element.at, id, kind, words, alike: [], children };
  if (element.attributes.has(HIDDEN_ATTRIBUTE)) node.hidden = true;
  if (element.attributes.has(LOCKED_ATTRIBUTE)) node.locked = true;
  if (element.attributes.has(NAME_ATTRIBUTE)) node.named = true;
  if (id !== null || node.hidden || node.locked || node.named) kept.add(node);
  else if (kind === "block" && children.length < 2) return children;
  return [node];
}
