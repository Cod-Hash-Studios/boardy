import { afterEach, expect, test } from "bun:test";
import { fireEvent, screen } from "@testing-library/react";
import { WordsBar } from "@/modules/boards/canvas/words-bar";
import { WordsField } from "@/modules/boards/canvas/words-field";
import { messageOf, renderWithProviders } from "../../../helpers/render";

const t = messageOf();
let field: WordsField | null = null;
afterEach(() => {
  field?.close();
  // A browser lets it go with the field; here it would be the next file's.
  document.getSelection()?.removeAllRanges();
});

/** The bar over a text of which all is selected. */
function setUp(link = "") {
  const left: string[] = [];
  const written = new WordsField(document.body, {
    words: { text: "read this", marks: [] },
    label: "Words",
    onChange: () => {},
    onLeave: () => left.push("the words"),
    onSelect: () => {},
    keeps: (target) => target instanceof Element && target.closest("[data-words-bar]") !== null,
  });
  field = written;
  written.focus(true);
  renderWithProviders(
    <WordsBar
      field={written}
      at={{ x: 200, top: 200, bottom: 220, marked: ["bold"], link }}
      onLeave={() => left.push("the bar")}
    />,
  );
  return { left, written };
}
const button = (key: "bold" | "italic" | "link") =>
  screen.getByRole("button", { name: t(`boards.board.words.${key}`) });

test("a press writes the part selected otherwise, and says how it is written", () => {
  const { written } = setUp();
  expect(button("bold").getAttribute("aria-pressed")).toBe("true");
  expect(button("italic").getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(button("italic"));
  expect(written.words.marks).toEqual([{ from: 0, to: 9, italic: true }]);
});

test("words that lead somewhere open it in a tab of its own, the board told nothing of", () => {
  setUp();
  const name = t("boards.board.words.openLink");
  expect(screen.queryByRole("link", { name })).toBeNull();
  field?.close();
  setUp("https://example.com/");
  const link = screen.getByRole("link", { name });
  expect(link.getAttribute("href")).toBe("https://example.com/");
  expect([link.getAttribute("target"), link.getAttribute("rel")]).toEqual([
    "_blank",
    "noopener noreferrer",
  ]);
});

test("a link is typed in the bar, refused when it leads nowhere, and the words are typed again", () => {
  const { left, written } = setUp();
  fireEvent.click(button("link"));
  const address = screen.getByRole("textbox", { name: t("boards.board.words.address") });
  fireEvent.change(address, { target: { value: "javascript:alert(1)" } });
  fireEvent.submit(address);
  expect(screen.getByRole("alert").textContent).toBe(t("boards.board.words.addressRefused"));
  expect(written.words.marks).toEqual([]);
  fireEvent.change(address, { target: { value: "example.com" } });
  fireEvent.submit(address);
  expect(written.words.marks).toEqual([{ from: 0, to: 9, link: "https://example.com/" }]);
  expect(document.activeElement === written.root).toBe(true);
  expect(left).toEqual([]);
});
