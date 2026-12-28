import { afterEach, expect, it } from "bun:test";
import { KeptWords } from "@/modules/start/components/kept-words";
import { renderWithProviders } from "../../helpers/render";

afterEach(() => localStorage.clear());

const shown = () => {
  renderWithProviders(<KeptWords title={<h1>Sign in</h1>} keptTitle={<h1>Keep it</h1>} />);
  return document.body.textContent;
};

it("STA-24: over the sign-in, who wrote on the landing finds their words", () => {
  localStorage.setItem(
    "boardy.wish",
    JSON.stringify({ words: "A shop for one chair", sent: true }),
  );
  expect(shown()).toContain("A shop for one chairKeep it");
});

it("keeps the page's own title for anyone else", () => {
  expect(shown()).toContain("Sign in");
});
