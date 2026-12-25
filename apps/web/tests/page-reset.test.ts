import { expect, it } from "bun:test";
import { undoTest } from "./setup";

/** One test changes, undoes and checks, so it holds in any file order. */
it("the page a test leaves, its address, title and the attributes of <html> and <body>, is put back", () => {
  window.history.replaceState(null, "", "/somewhere?tab=2");
  document.title = "Left behind";
  document.documentElement.setAttribute("lang", "de");
  document.body.setAttribute("data-scroll-locked", "1");
  document.body.style.pointerEvents = "none";

  undoTest();
  expect(window.location.pathname + window.location.search).toBe("/");
  expect(document.title).toBe("");
  expect(document.documentElement.getAttributeNames()).toEqual([]);
  expect(document.body.getAttributeNames()).toEqual([]);
});
