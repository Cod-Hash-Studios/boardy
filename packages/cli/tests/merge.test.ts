import { describe, test } from "node:test";
import { expect } from "expect";
import { merged } from "../src/merge.ts";

const part = `<nav>
  <a href="home.html">Accueil</a>
  <a href="panier.html">Panier</a>
  <p>Ouvert</p>
</nav>
`;
const sheet = `:root {
  --brand: #ff0000;
  --space: 8px;
}
`;

describe("two changes of one file", () => {
  test("in two places are put together, whichever came first", () => {
    const mine = part.replace("Accueil", "Bienvenue");
    const theirs = part.replace("Ouvert", "Fermé");
    const both = mine.replace("Ouvert", "Fermé");
    expect(merged("part", part, mine, theirs)).toBe(both);
    expect(merged("part", part, theirs, mine)).toBe(both);
  });

  test("of the same line, of lines that touch, or around one another's are left to their author", () => {
    const mine = part.replace("Panier", "Mon panier");
    expect(merged("part", part, mine, part.replace("Panier", "Sac"))).toBeNull();
    expect(merged("part", part, mine, part.replace("Ouvert", "Fermé"))).toBeNull();
    const around = part.replace("Accueil", "Bienvenue").replace("Ouvert", "Fermé");
    expect(merged("part", part, mine, around)).toBeNull();
  });

  test("both adding variables to the sheet's end keep both, a part's lines never", () => {
    const mine = sheet.replace("8px;\n", "8px;\n  /* mien */\n  --radius: 4px;\n");
    const theirs = sheet.replace("8px;\n", "8px;\n  --accent: #00ff00;\n");
    const both = merged("variables", sheet, mine, theirs);
    expect(both).toBe(
      sheet.replace("8px;\n", "8px;\n  --accent: #00ff00;\n  /* mien */\n  --radius: 4px;\n"),
    );
    expect(merged("part", sheet, mine, theirs)).toBeNull();
  });

  test("a variable both wrote is no one's to choose, even in two places", () => {
    const mine = sheet.replace("8px;\n", "8px;\n  --accent: blue;\n");
    const theirs = sheet.replace(":root {\n", ":root {\n  --accent: green;\n");
    expect(merged("variables", sheet, mine, theirs)).toBeNull();
    // Taken away there, given another value here.
    expect(
      merged(
        "variables",
        sheet,
        sheet.replace("8px", "12px"),
        sheet.replace("  --space: 8px;\n", ""),
      ),
    ).toBeNull();
  });

  test("a rule closed on one side and variables added on the other are not mixed", () => {
    const mine = sheet.replace("8px;\n", "8px;\n  --radius: 4px;\n");
    const theirs = sheet.replace(
      "8px;\n}\n",
      '8px;\n}\n[data-theme="dark"] {\n  --brand: #900;\n}\n',
    );
    const both = merged("variables", sheet, mine, theirs);
    expect(both).toBe(`${mine}[data-theme="dark"] {\n  --brand: #900;\n}\n`);
  });
});
