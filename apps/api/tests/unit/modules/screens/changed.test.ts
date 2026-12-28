import { describe, expect, it } from "bun:test";
import { changedElement } from "../../../../src/modules/screens/changed";
import { elementsOf } from "../../../../src/modules/screens/elements";

const page = (hero: string, prices: string, style = "h1{color:red}") =>
  `<!doctype html><html><head><meta charset="utf-8"><style>${style}</style></head><body><header id="hero"><h1>${hero}</h1><img src="a.png"></header><section id="prices">${prices}</section><footer>Fin</footer></body></html>`;
const ROWS = "<ul><li>Un</li><li>Deux</li></ul>";

/** What of the page changed, by its tag and its id. */
function between(before: string, after: string): string | null {
  const at = changedElement(before, after);
  if (at === null) return null;
  const element = elementsOf(after).elements[at];
  const id = element?.attributes.get("id");
  return `${element?.tag}${id ? `#${id}` : ""}`;
}

describe("the element a write changed (BRD-74)", () => {
  const was = page("Bonjour", ROWS);
  it("is the smallest that holds all of it", () => {
    expect(between(was, page("Bienvenue", ROWS))).toBe("h1");
    expect(between(was, page("Bonjour", "<ul><li>Un</li><li>Trois</li></ul>"))).toBe("li");
    expect(between(was, page("Bonjour", "<ul><li>Un</li><li>Deux</li><li>Trois</li></ul>"))).toBe(
      "ul",
    );
    expect(between(was, page("Bonjour", "<ul><li>Un</li></ul>"))).toBe("ul");
    expect(between(was, page("Bonjour", "<p>Rien</p>"))).toBe("p");
    expect(between(was, was.replace("a.png", "b.png"))).toBe("img");
  });
  it("is none where the page changed in several places, by its style, or not at all", () => {
    expect(between(was, page("Bienvenue", "<p>Rien</p>"))).toBeNull();
    expect(between(was, page("Bonjour", ROWS, "h1{color:blue}"))).toBeNull();
    expect(between(was, was)).toBeNull();
    expect(between("", was)).toBeNull();
  });
  it("counts places as the page does, whatever is left unclosed", () => {
    const loose = (word: string) =>
      `<body><p>Un<p>Deux<div><br/><b>${word}</b></div><textarea><i></textarea></body>`;
    expect(between(loose("a"), loose("b"))).toBe("b");
  });
});
