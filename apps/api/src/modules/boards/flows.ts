import type { PlayFlowDTO } from "@app/types/modules/boards/dto";

/** A zone or a section the page shows. */
export interface Container {
  id: string;
  parentId: string | null;
  name: string;
  x: number;
  y: number;
}

const asRead = (a: Container, b: Container) =>
  a.y - b.y || a.x - b.x || Number(a.id > b.id) - Number(a.id < b.id);

/** What each one holds, in the order given. */
function byParent<T extends { parentId: string | null }>(
  all: readonly T[],
): Map<string | null, T[]> {
  const held = new Map<string | null, T[]>();
  for (const one of all) {
    const own = held.get(one.parentId);
    if (own) own.push(one);
    else held.set(one.parentId, [one]);
  }
  return held;
}

/**
 * The paths of a page: the screens that lie on it first, then its zones and sections as its tree is
 * walked, each level from the top, then from the left. One that holds no screen itself is no path,
 * and what it holds still is. `screens` come in the board's order, which each path keeps.
 *
 * With `sectionId`, that section and what it holds alone: what holds it is not said.
 */
export function flowsOf(
  containers: readonly Container[],
  screens: readonly { id: string; parentId: string | null }[],
  sectionId: string | null = null,
): PlayFlowDTO[] {
  const held = byParent(screens);
  const children = byParent([...containers].sort(asRead));
  const flows: PlayFlowDTO[] = [];
  const add = (id: string | null, name: string, within: string | null) => {
    const own = held.get(id);
    if (own) flows.push({ id, name, within, screens: own.map((screen) => screen.id) });
  };
  const walk = (container: Container, within: string | null) => {
    add(container.id, container.name, within);
    for (const child of children.get(container.id) ?? []) walk(child, container.name);
  };
  if (sectionId === null) add(null, "", null);
  const roots =
    sectionId === null
      ? (children.get(null) ?? [])
      : containers.filter((container) => container.id === sectionId);
  for (const root of roots) walk(root, null);
  return flows;
}
