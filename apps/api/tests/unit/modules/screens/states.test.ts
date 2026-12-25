import { expect, test } from "bun:test";
import { inState, statesIn } from "../../../../src/modules/screens/states";

const PAGE = `<!doctype html><html lang="fr"><head><title>x</title></head><body>
<ul data-cb-when="base">a</ul><p data-cb-when="empty error">b</p><p data-cb-when='error No'>c</p></body></html>`;

test("PRO-23: a file's states are those its elements name, once each, the base and what names none left out", () => {
  expect(statesIn(PAGE)).toEqual(["empty", "error"]);
  expect(statesIn("<p>empty</p>")).toEqual([]);
});

test("PRO-23: a page is served in its base unless it holds the state asked, before any of it is painted", () => {
  const base = inState(PAGE);
  expect(base).toContain('[data-cb-when]:not([data-cb-when~="base"]){display:none!important}');
  expect(base.indexOf('data-boardy="when"')).toBeLessThan(base.indexOf("<title>"));
  expect(base).not.toContain("data-cb-state");
  expect(inState(PAGE, "empty")).toContain('<html data-cb-state="empty" lang="fr">');
  expect(inState(PAGE, "empty")).toContain('~="empty"]');
  expect(inState(PAGE, 'x"]{}')).toBe(base);
  expect(inState("<p>rien</p>", "empty")).toBe("<p>rien</p>");
  // A fragment with no head is styled too.
  expect(inState('<p data-cb-when="empty">x</p>')).toStartWith('<style data-boardy="when">');
});
