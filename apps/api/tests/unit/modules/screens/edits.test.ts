import { describe, expect, it } from "bun:test";
import { applyEdits, markElements } from "../../../../src/modules/screens/edits";
import { withLinkScript } from "../../../../src/modules/screens/html";
import { worked } from "../../../helpers/work";

/**
 * BRD-50: a screen's elements changed by hand on the board. Each element is named by its place in
 * the file's own order, marked as the screen is served and read again as an edit is applied; what
 * no edit names stays byte for byte.
 */
const PAGE =
  '<!doctype html><html><head><title>Panier</title></head><body><h1>Votre <b>panier</b></h1><p class="lead">Trois articles</p><img src="a.png"><div style="position:absolute;left:10px;top:20px;color:red">Badge</div></body></html>';

describe("a screen's elements, by their place in the file", () => {
  it("marks each element of the body with its place, and leaves the rest as it was", () => {
    const marked = markElements(PAGE);
    // Counted, never marked: the document, its head and what it holds, the body itself.
    expect(marked).toContain('<html><head><title>Panier</title></head><body><h1 data-cb-at="4">');
    expect(marked).toContain('<h1 data-cb-at="4">Votre <b data-cb-at="5">panier</b></h1>');
    expect(marked).toContain('<p class="lead" data-cb-at="6">Trois articles</p>');
    expect(marked).toContain('<img src="a.png" data-cb-at="7">');
    expect(marked.replace(/ data-cb-at="\d+"/g, "")).toBe(PAGE);
  });

  it("changes an element's words as text, never as markup", () => {
    const edited = applyEdits(PAGE, [{ kind: "text", at: 6, text: "Deux <articles>" }]);
    expect(edited).toBe(PAGE.replace("Trois articles", "Deux &lt;articles&gt;"));
  });

  it("refuses the words of an element that holds other elements, which they would erase", () => {
    expect(() => applyEdits(PAGE, [{ kind: "text", at: 4, text: "Panier" }])).toThrow(
      "holds other elements",
    );
  });

  it("removes an element with what it holds", () => {
    expect(applyEdits(PAGE, [{ kind: "remove", at: 4 }])).toBe(
      PAGE.replace("<h1>Votre <b>panier</b></h1>", ""),
    );
  });

  it("places an element, its other declarations kept", () => {
    const edited = applyEdits(PAGE, [{ kind: "place", at: 8, left: 120, top: 48 }]);
    expect(edited).toContain('style="position:absolute;color:red;left:120px;top:48px"');
  });

  it("applies several edits read against the same file, whatever their order", () => {
    const edited = applyEdits(PAGE, [
      { kind: "remove", at: 7 },
      { kind: "text", at: 6, text: "Deux articles" },
    ]);
    expect(edited).toContain('<p class="lead">Deux articles</p>');
    expect(edited).not.toContain("a.png");
  });

  it("hands the served page the file's SHA-256 on its script, a value of no other form refused", () => {
    const sha = "a".repeat(64);
    expect(withLinkScript("<body></body>", sha)).toContain(`data-boardy="links" data-sha="${sha}"`);
    expect(withLinkScript("<body></body>", '"><script>')).not.toContain(
      'data-boardy="links" data-sha',
    );
  });

  it("changes the words of an element that holds others, keeping the elements it held", () => {
    const edited = applyEdits(PAGE, [
      { kind: "html", at: 4, html: "Notre <b>panier</b> du jour<br>à vous" },
    ]);
    expect(edited).toContain("<h1>Notre <b>panier</b> du jour<br>à vous</h1>");
    expect(edited.replace("<h1>Notre <b>panier</b> du jour<br>à vous</h1>", "")).toBe(
      PAGE.replace("<h1>Votre <b>panier</b></h1>", ""),
    );
  });

  it("refuses words that bring an element the element did not hold", () => {
    expect(() =>
      applyEdits(PAGE, [{ kind: "html", at: 4, html: 'Votre <img src="x" onerror="alert(1)">' }]),
    ).toThrow("bring an element");
    expect(() =>
      applyEdits(PAGE, [{ kind: "html", at: 4, html: 'Votre <b onclick="x()">panier</b>' }]),
    ).toThrow("bring an element");
  });

  it("refuses an element the file does not have", () => {
    expect(() => applyEdits(PAGE, [{ kind: "remove", at: 99 }])).toThrow("no element 99");
  });

  it("costs what the file's length does, its elements all open one in another", () => {
    const page = `<body><p>Un mot</p>${"<div>".repeat(150_000)}</body>`;
    const removed = Array.from({ length: 50 }, (_, at) => ({
      kind: "remove" as const,
      at: at + 2,
    }));
    const { answer: edited, work } = worked(() => {
      expect(() => applyEdits(page, removed)).toThrow("never closes");
      return applyEdits(page, [{ kind: "text", at: 1, text: "Deux" }]);
    });
    // Long before one that costs the square of its length would be.
    expect(work).toBeLessThan(4000);
    expect(edited).toBe(page.replace("Un mot", "Deux"));
  });
});
