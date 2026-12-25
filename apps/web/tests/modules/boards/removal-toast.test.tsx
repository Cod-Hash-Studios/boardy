import { expect, it, mock } from "bun:test";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRemovalToast } from "@/modules/boards/components/use-removal-toast";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

/**
 * The removal's toast (BRD-28): « Image supprimée » with an « Annuler » that
 * undoes that removal's own entry on the page's stack, even after other gestures; it ends when the
 * history says that entry can no longer be undone: left the stack, its page left, one of its objects
 * back another way.
 */
function Probe({ undo }: { undo: (entryId?: string) => Promise<void> }) {
  const removal = useRemovalToast({ undo });
  return (
    <>
      <button type="button" onClick={() => removal.removed(1, "e1")}>
        removed e1
      </button>
      <button type="button" onClick={() => removal.removed(2, "e2")}>
        removed e2
      </button>
      <button type="button" onClick={() => removal.ended("e1")}>
        ended e1
      </button>
      <button type="button" onClick={() => removal.ended("e2")}>
        ended e2
      </button>
    </>
  );
}

async function toastOf(text: string) {
  const region = await screen.findByRole("region", { name: t("common.ui.notifications") });
  return (await within(region).findByText(text)).closest("[data-slot=toast]") as HTMLElement;
}

it("undoes its own removal's entry when « Annuler » is pressed, not the last gesture", async () => {
  const undo = mock(() => Promise.resolve());
  renderWithProviders(<Probe undo={undo} />);
  await userEvent.click(screen.getByRole("button", { name: "removed e1" }));
  const shown = await toastOf("Image supprimée");
  await userEvent.click(within(shown).getByRole("button", { name: t("boards.board.undoRemoval") }));
  expect(undo).toHaveBeenCalledWith("e1");
});

it("ends when its entry ends, and not when another's does", async () => {
  renderWithProviders(<Probe undo={() => Promise.resolve()} />);
  await userEvent.click(screen.getByRole("button", { name: "removed e1" }));
  await toastOf("Image supprimée");
  await userEvent.click(screen.getByRole("button", { name: "ended e2" }));
  await toastOf("Image supprimée");
  await userEvent.click(screen.getByRole("button", { name: "ended e1" }));
  await waitFor(() => expect(screen.queryByText("Image supprimée")).toBeNull());
});

it("shows the newest removal's: an older one's end leaves it up", async () => {
  const undo = mock(() => Promise.resolve());
  renderWithProviders(<Probe undo={undo} />);
  await userEvent.click(screen.getByRole("button", { name: "removed e1" }));
  await userEvent.click(screen.getByRole("button", { name: "removed e2" }));
  const shown = await toastOf("2 images supprimées");
  await userEvent.click(screen.getByRole("button", { name: "ended e1" }));
  await toastOf("2 images supprimées");
  await userEvent.click(within(shown).getByRole("button", { name: t("boards.board.undoRemoval") }));
  expect(undo).toHaveBeenCalledWith("e2");
});

it("says no sentence of its own: a skip is the history's alone", () => {
  expect(t("boards.board.imageGone")).toBe("Cette image peut ne plus revenir.");
});
