import { describe, expect, it } from "bun:test";
import {
  closeTab,
  moveTab,
  NO_TABS,
  openTab,
  reopenTab,
  selectTab,
  stepTab,
  TABS_MAX,
  type Tabs,
  tabShowing,
  updateTab,
} from "../src/tabs";

const tab = (id: number) => ({ id, path: `/boards/${id}`, title: `Board ${id}` });
const three: Tabs = { open: [tab(1), tab(2), tab(3)], active: 2, closed: [] };
const ids = ({ open }: Tabs) => open.map(({ id }) => id);

describe("a window's tabs", () => {
  it("opens beside the active one and shows it", () => {
    const opened = openTab(three, tab(4));
    expect(ids(opened)).toEqual([1, 2, 4, 3]);
    expect(opened.active).toBe(4);
    expect(openTab(NO_TABS, tab(1)).active).toBe(1);
  });

  it("shows the neighbour of the one closed", () => {
    expect(closeTab(three, 2).active).toBe(3);
    expect(closeTab({ ...three, active: 3 }, 3).active).toBe(2);
    expect(closeTab(three, 1).active).toBe(2);
    expect(closeTab({ open: [tab(1)], active: 1, closed: [] }, 1).active).toBeNull();
    expect(closeTab(three, 9)).toBe(three);
  });

  it("opens again what was closed, the last first, or the one named", () => {
    const closed = closeTab(closeTab(three, 1), 2);
    expect(ids(reopenTab(closed))).toEqual([3, 2]);
    const named = reopenTab(closed, 1);
    expect(ids(named)).toEqual([3, 1]);
    expect(named.closed.map(({ id }) => id)).toEqual([2]);
    expect(reopenTab(three)).toBe(three);
  });

  it("steps round both ends", () => {
    expect(stepTab({ ...three, active: 3 }, 1).active).toBe(1);
    expect(stepTab({ ...three, active: 1 }, -1).active).toBe(3);
    expect(stepTab(NO_TABS, 1)).toBe(NO_TABS);
  });

  it("moves, selects and renames one it holds", () => {
    expect(ids(moveTab(three, 1, 2))).toEqual([2, 3, 1]);
    expect(selectTab(three, 9)).toBe(three);
    expect(updateTab(three, 1, { title: "Home" }).open[0]?.title).toBe("Home");
  });

  it("knows the one that shows a page, gone further in or not", () => {
    const inside = updateTab(three, 1, { path: "/boards/1?page=2" });
    expect(tabShowing(inside, "/boards/2")?.id).toBe(2);
    expect(tabShowing(inside, "/boards/1")?.id).toBe(1);
    expect(tabShowing(inside, "/boards/1?page=2")?.id).toBe(1);
    // Another place of the same page is another tab.
    expect(tabShowing(inside, "/boards/1?page=3")).toBeUndefined();
    expect(tabShowing(inside, "/boards")).toBeUndefined();
  });

  it("stops at its most", () => {
    let tabs = NO_TABS;
    for (let id = 1; id <= TABS_MAX + 1; id++) tabs = openTab(tabs, tab(id));
    expect(tabs.open).toHaveLength(TABS_MAX);
  });
});
