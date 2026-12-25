/** A window's tabs, each a document: plain values, the pages themselves are `window.ts`'s. */
export interface Tab {
  readonly id: number;
  /** The document's address on the product's origin, without it. */
  readonly path: string;
  readonly title: string;
}

export interface Tabs {
  readonly open: readonly Tab[];
  /** `null` only when none is open. */
  readonly active: number | null;
  /** The last closed first. */
  readonly closed: readonly Tab[];
}

const CLOSED_KEPT = 10;
/** Past this a window says no more, and a state file stays small. */
export const TABS_MAX = 50;

export const NO_TABS: Tabs = { open: [], active: null, closed: [] };

/** Opened beside the active one, as a browser does. */
export function openTab(tabs: Tabs, tab: Tab): Tabs {
  if (tabs.open.length >= TABS_MAX) return tabs;
  const at = tabs.open.findIndex(({ id }) => id === tabs.active) + 1;
  return { ...tabs, open: tabs.open.toSpliced(at || tabs.open.length, 0, tab), active: tab.id };
}

export function selectTab(tabs: Tabs, id: number): Tabs {
  return tabs.open.some((tab) => tab.id === id) ? { ...tabs, active: id } : tabs;
}

/**
 * The tab that shows a page already. An address that names no part of it, as a shared link does, is
 * shown by a tab gone further in: a board's writes there the page it is on.
 */
export function tabShowing({ open }: Tabs, path: string): Tab | undefined {
  const whole = open.find((tab) => tab.path === path);
  if (whole || /[?#]/.test(path)) return whole;
  return open.find((tab) => tab.path.split(/[?#]/)[0] === path);
}

/** The active one closed, its right neighbour takes its place, or its left at the end. */
export function closeTab(tabs: Tabs, id: number): Tabs {
  const at = tabs.open.findIndex((tab) => tab.id === id);
  const closing = tabs.open[at];
  if (!closing) return tabs;
  const open = tabs.open.toSpliced(at, 1);
  return {
    open,
    active: tabs.active === id ? ((open[at] ?? open[at - 1])?.id ?? null) : tabs.active,
    closed: [closing, ...tabs.closed].slice(0, CLOSED_KEPT),
  };
}

/** The next one, or the one before, round the ends. */
export function stepTab(tabs: Tabs, by: 1 | -1): Tabs {
  const at = tabs.open.findIndex(({ id }) => id === tabs.active);
  const next = tabs.open.at((at + by) % tabs.open.length);
  return at < 0 || !next ? tabs : { ...tabs, active: next.id };
}

export function moveTab(tabs: Tabs, id: number, to: number): Tabs {
  const at = tabs.open.findIndex((tab) => tab.id === id);
  const moved = tabs.open[at];
  if (!moved) return tabs;
  return { ...tabs, open: tabs.open.toSpliced(at, 1).toSpliced(to, 0, moved) };
}

export function updateTab(tabs: Tabs, id: number, change: Partial<Omit<Tab, "id">>): Tabs {
  return {
    ...tabs,
    open: tabs.open.map((tab) => (tab.id === id ? { ...tab, ...change } : tab)),
  };
}

/** A closed one, the last unless another is named, opened again where the active one is. */
export function reopenTab(tabs: Tabs, id = tabs.closed[0]?.id): Tabs {
  const tab = tabs.closed.find((closed) => closed.id === id);
  if (!tab || tabs.open.length >= TABS_MAX) return tabs;
  return openTab({ ...tabs, closed: tabs.closed.filter((closed) => closed !== tab) }, tab);
}
