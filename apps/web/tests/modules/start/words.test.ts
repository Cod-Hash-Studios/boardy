import { expect, it } from "bun:test";
import {
  answersForAgent,
  nameFromEmail,
  pagesOf,
  sitesIn,
  wordsForAgent,
} from "@/modules/start/lib/words";

it.each([
  ["camille.roux@example.com", "Camille Roux"],
  ["nate+boardy@example.com", "Nate"],
  ["j_martin42@example.com", "J Martin"],
  ["élodie@example.com", "Élodie"],
  ["42@example.com", "Someone new"],
  ["", "Someone new"],
])("STA-02: %s is called %s", (email, name) => {
  expect(nameFromEmail(email)).toBe(name);
});

it("STA-26: a real reference goes to the agent by its site, its address and its id", () => {
  const words = wordsForAgent(
    "A page for a wooden chair",
    [{ kind: "library", id: crypto.randomUUID(), picture: "oryzo", keep: ["name"] }],
    [
      {
        id: "oryzo",
        title: "A cork coaster",
        small: "/s.webp",
        medium: "/m.webp",
        large: "/l.webp",
        width: 1200,
        height: 750,
        keep: [{ id: "name", label: "the big wordmark", area: { x: 3, y: 8, w: 43, h: 15 } }],
        credit: { site: "Oryzo", url: "https://oryzo.ai", by: "Lusion" },
      },
    ],
  );
  expect(words.startsWith("A page for a wooden chair\n")).toBe(true);
  expect(words).toContain(
    '- Oryzo (https://oryzo.ai, reference "oryzo"): what it does best is the big wordmark.',
  );
  expect(words).toContain("with the references tool");
});

it.each([
  ["a new version of my site cse.example.com please", ["https://cse.example.com/"]],
  ["redo https://shop.example.com/fr/chairs, softer.", ["https://shop.example.com/fr/chairs"]],
  ["like example.com and Example.com", ["https://example.com/"]],
  ["write to camille@example.com", []],
  ["put it in index.html, then style.css", []],
  ["sold at 12.50 euros. Then more...", []],
  ["http://plain.example.com", ["https://plain.example.com/"]],
])("STA-27: the sites named in “%s”", (words, sites) => {
  expect(sitesIn(words)).toEqual(sites);
});

it("STA-06, STA-27: the pages pasted come before the sites named, each once, and no more than a run takes", () => {
  const link = (url: string) => ({ kind: "link" as const, id: crypto.randomUUID(), url });
  expect(
    pagesOf("my site example.com", [link("https://a.example/x"), link("https://example.com/")]),
  ).toEqual(["https://a.example/x", "https://example.com/"]);
  const many = Array.from({ length: 12 }, (_, n) => `s${n}.example.com`).join(" ");
  expect(pagesOf(many, [])).toHaveLength(8);
});

it("STA-27: what was answered goes under its question, and what was left unsaid goes nowhere", () => {
  expect(
    answersForAgent(
      [
        { ask: "Who is it for?", said: ["Staff", "HR"] },
        { ask: "What stays?", said: [] },
      ],
      " Keep the logo. ",
    ),
  ).toBe("You asked, and they answered:\n- Who is it for? Staff ; HR\n\nThey add: Keep the logo.");
  expect(answersForAgent([{ ask: "What stays?", said: [] }], "")).toBe("");
});
