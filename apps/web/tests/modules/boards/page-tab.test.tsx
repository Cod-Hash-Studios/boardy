import { expect, test } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PageTab } from "@/modules/boards/components/page-tab";
import { messageOf, renderWithProviders } from "../../helpers/render";

const said = (key: "menu" | "name" | "rename", name = "") =>
  messageOf()(`boards.board.pageTab.${key}`).replace("{name}", name);

test("BRD-51: renamed from its menu, a page's name keeps the keyboard, whatever menu was open before", async () => {
  const user = userEvent.setup();
  renderWithProviders(
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>Another</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>One</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PageTab
        page={{ id: crypto.randomUUID(), name: "Accueil", revision: 1, position: 0 }}
        active
        canEdit
        last={false}
        onOpen={() => {}}
        onArchived={() => {}}
      />
    </>,
  );
  await user.click(screen.getByRole("button", { name: "Another" }));
  await screen.findByRole("menuitem", { name: "One" });
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

  await user.click(await screen.findByRole("button", { name: said("menu", "Accueil") }));
  await user.click(await screen.findByRole("menuitem", { name: said("rename") }));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await user.keyboard("Vitrine");
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: said("name") }).value).toBe(
    "Vitrine",
  );
});
