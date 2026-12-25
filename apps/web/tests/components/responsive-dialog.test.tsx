import { describe, expect, it, spyOn } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { UnsavedChanges } from "@/components/unsaved-changes";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

function Opener({ dirty = false, fields = 2 }: { dirty?: boolean; fields?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <ResponsiveDialog open={open} onOpenChange={setOpen} title="A task">
        <UnsavedChanges when={dirty} />
        {["Field 1", "Field 2"].slice(0, fields).map((name) => (
          <input key={name} aria-label={name} />
        ))}
      </ResponsiveDialog>
    </>
  );
}

function onAPhone() {
  spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as never,
  );
}

describe("ResponsiveDialog", () => {
  it("is a dialog on a computer, and gives the focus back to its opener once closed", async () => {
    renderWithProviders(<Opener />);
    const opener = screen.getByRole("button", { name: "Open" });
    await userEvent.click(opener);

    const dialog = await screen.findByRole("dialog", { name: "A task" });
    expect(dialog.getAttribute("data-slot")).toBe("dialog-content");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it("is a sheet from the bottom on a phone", async () => {
    onAPhone();
    renderWithProviders(<Opener />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));

    const sheet = await screen.findByRole("dialog", { name: "A task" });
    // Base UI's drawer, which a finger drags down to dismiss.
    expect(sheet.getAttribute("data-slot")).toBe("bottom-sheet-content");
    expect(sheet.getAttribute("data-swipe-direction")).toBe("down");
  });

  it("asks inside the same dialog before closing a longer form, never in a second one", async () => {
    renderWithProviders(<Opener dirty />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByRole("dialog", { name: "A task" });

    await userEvent.keyboard("{Escape}");
    const ask = await screen.findByRole("group", { name: t("common.unsaved.title") });
    // One dialog on the page, the question inside it, and no alert dialog stacked over it.
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog").contains(ask)).toBe(true);
    // Keeping editing is the default: the focus is on it.
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: t("common.unsaved.keep") }),
    );

    await userEvent.click(screen.getByRole("button", { name: t("common.unsaved.keep") }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: t("common.unsaved.title") })).toBeNull(),
    );
    expect(screen.queryByRole("dialog", { name: "A task" })).not.toBeNull();

    // A second Escape while it asks goes back to editing too.
    await userEvent.keyboard("{Escape}");
    await screen.findByRole("group", { name: t("common.unsaved.title") });
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: t("common.unsaved.title") })).toBeNull(),
    );

    await userEvent.click(screen.getByRole("button", { name: t("common.close") }));
    await userEvent.click(await screen.findByRole("button", { name: t("common.unsaved.discard") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes a one-field form at once, without asking", async () => {
    renderWithProviders(<Opener dirty fields={1} />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByRole("dialog", { name: "A task" });

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
