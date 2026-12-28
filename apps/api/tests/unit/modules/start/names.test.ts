import { describe, expect, it } from "bun:test";
import { nameFromWords, studioOf } from "../../../../src/modules/start/names";

describe("a board named after the words that ask for it (STA-04)", () => {
  it.each([
    ["A landing page for a cargo bike, quiet and green.", "Landing page for a cargo bike"],
    ["I want to make an app to book tennis courts", "App to book tennis courts"],
    ["make me the menu of a tapas bar", "Menu of a tapas bar"],
    ["Bakery", "Bakery"],
    ["Another idea for the shop", "Another idea for the shop"],
    ["  A\n\nshop ", "Shop"],
    ["a".repeat(60), `A${"a".repeat(39)}`],
    ["!!", "First project"],
    // Asked in French, and a site named, which says it better than the sentence.
    [
      "je voudrais une app de livraison pour mon resto à Lausanne",
      "App de livraison pour mon resto",
    ],
    ["Fais-moi un tableau de bord", "Tableau de bord"],
    ["fais moi une nouvelle version de mon site cse.example.com stp", "cse.example.com"],
    ["Refais la page d'accueil de https://www.example.ch/fr.", "example.ch"],
    // No name ends on the word that led to the rest.
    ["The booking page of our small sauna by the lake", "Booking page of our small sauna"],
  ])("%s", (words, name) => expect(nameFromWords(words)).toBe(name));

  it("stops between two words, never inside one", () => {
    const name = nameFromWords("A marketplace where neighbours lend each other their garden tools");
    expect(name).toBe("Marketplace where neighbours lend each");
  });
});

describe("the organization of who was invited nowhere (STA-01)", () => {
  it("takes the first of their names", () => {
    expect(studioOf("Nate Hart")).toBe("Nate's studio");
    expect(studioOf("a".repeat(100)).length).toBeLessThanOrEqual(100);
  });
});
