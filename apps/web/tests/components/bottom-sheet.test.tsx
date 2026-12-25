import { expect, it } from "bun:test";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  BottomSheet,
  BottomSheetAction,
  BottomSheetActions,
  BottomSheetCancel,
  BottomSheetContent,
  BottomSheetTitle,
  BottomSheetTrigger,
} from "@/components/ui/bottom-sheet";

/**
 * The action sheet a phone shows in place of a menu or a confirmation: a
 * finger drags it down (the kit page's end-to-end spec, on a touch screen),
 * and every other way out works without one.
 */
function Sheet({ onArchive }: { onArchive: () => void }) {
  return (
    <BottomSheet>
      <BottomSheetTrigger>Actions</BottomSheetTrigger>
      <BottomSheetContent>
        <BottomSheetTitle>Row actions</BottomSheetTitle>
        <BottomSheetActions>
          <BottomSheetAction onClick={onArchive}>Archive</BottomSheetAction>
          <BottomSheetAction destructive>Delete</BottomSheetAction>
        </BottomSheetActions>
        <BottomSheetCancel>Cancel</BottomSheetCancel>
      </BottomSheetContent>
    </BottomSheet>
  );
}

it("is a dialog its title names, closed by Escape, the focus back on its trigger", async () => {
  render(<Sheet onArchive={() => {}} />);
  const trigger = screen.getByRole("button", { name: "Actions" });
  await userEvent.click(trigger);
  const sheet = await screen.findByRole("dialog", { name: "Row actions" });
  expect(sheet.contains(document.activeElement)).toBe(true);
  // The handle is drawn for a finger and named to nobody.
  expect(sheet.querySelector("[data-slot=bottom-sheet-handle]")?.getAttribute("aria-hidden")).toBe(
    "true",
  );
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
});

it("runs an action and closes, and Cancel closes without acting", async () => {
  let archived = 0;
  render(<Sheet onArchive={() => archived++} />);
  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(archived).toBe(1);

  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(archived).toBe(1);
});
