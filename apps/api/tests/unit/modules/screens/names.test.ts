import { describe, expect, it } from "bun:test";
import { elementsOf } from "../../../../src/modules/screens/elements";
import { nameOf } from "../../../../src/modules/screens/names";

/** The name of the first element of a tag. */
function named(html: string, tag: string) {
  const file = elementsOf(html);
  const element = file.elements.find((one) => one.tag === tag);
  if (!element) throw new Error(`no ${tag}`);
  return nameOf(file, element);
}

describe("an element named as a person would", () => {
  it.each([
    [
      "a button by its words",
      "<button><b>Demander</b> une d&eacute;mo</button>",
      "button",
      "button",
      "Demander une démo",
    ],
    [
      "an image by what it shows",
      '<img alt="Une &quot;table&quot;" src="a.png">',
      "img",
      "image",
      'Une "table"',
    ],
    [
      "an image that says nothing by its file",
      '<img src="assets/hero.png">',
      "img",
      "image",
      "hero",
    ],
    ["a field by its hint", '<input placeholder="Ton e-mail">', "input", "field", "Ton e-mail"],
    [
      "a button that is a field",
      '<input type="submit" value="Envoyer">',
      "input",
      "button",
      "Envoyer",
    ],
    [
      "a section by its title",
      "<section><p>Offres</p><h2>Solo</h2></section>",
      "section",
      "section",
      "Solo",
    ],
    ["a block by the first thing it says", "<div><p>Un</p><p>Deux</p></div>", "div", "block", "Un"],
    [
      "a wrapper of words alone as a text",
      "<div>Bon<strong>jour</strong></div>",
      "div",
      "text",
      "Bon jour",
    ],
    ["an element that says nothing by its kind", "<div><svg></svg></div>", "div", "block", ""],
    ["an unknown entity as written", "<p>&nothing; &#39;x&#39;</p>", "p", "text", "&nothing; 'x'"],
  ] as const)("%s", (_what, html, tag, kind, words) => {
    expect(named(html, tag)).toEqual({ kind, words });
  });

  it("says nothing a database refuses to keep", () => {
    expect(named("<p>&#xD800;Solo\0&#0;</p>", "p").words).toBe("&#xD800;Solo &#0;");
  });

  it("cuts a long text at 60 letters", () => {
    expect([...named(`<p>${"é".repeat(90)}</p>`, "p").words]).toHaveLength(60);
  });
});
