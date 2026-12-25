import { expect, it } from "bun:test";
import { screen } from "@testing-library/react";
import { BoardShortcuts } from "@/modules/boards/components/board-shortcuts";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

it("names the lasso, the eraser, the palette and what a text is written with, each by its keys", async () => {
  renderWithProviders(<BoardShortcuts open onOpenChange={() => {}} />);
  await screen.findByRole("dialog");
  const keys = new Map(
    screen
      .getAllByRole("term")
      .map((term) => [term.textContent, term.parentElement?.querySelector("dd")?.textContent]),
  );
  // A tool has one name, the bar's.
  for (const [tool, key] of [
    ["select", "V"],
    ["hand", "H"],
    ["lasso", "Q"],
    ["eraser", "E"],
  ] as const)
    expect(keys.get(t(`boards.board.tools.${tool}`))).toBe(key);
  expect(keys.get(t("boards.shortcuts.palette"))).toMatch(/^(⌘|Ctrl)K$/);
  expect(keys.get(t("boards.board.words.bold"))).toMatch(/^(⌘|Ctrl)B$/);
  for (const word of ["italic", "strike", "code", "link", "openLink"] as const)
    expect(keys.has(t(`boards.board.words.${word}`))).toBe(true);
});
