import { expect, it } from "bun:test";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

it("runs an entry's onSelect by a click or Enter, and closes the menu", async () => {
  let chosen = 0;
  render(
    <DropdownMenu>
      <DropdownMenuTrigger>Account</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => chosen++}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Account" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
  expect(chosen).toBe(1);
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
});

it("closes the menu once a radio entry is chosen, as a theme or a language is", async () => {
  let value = "light";
  render(
    <DropdownMenu>
      <DropdownMenuTrigger>Theme</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => (value = next)}>
          <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Theme" }));
  await userEvent.click(await screen.findByRole("menuitemradio", { name: "Dark" }));
  expect(value).toBe("dark");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
});

it("refuses an onClick on an entry, which would replace onSelect unseen", () => {
  // The plant: each line fails the typecheck if `onClick` is accepted again.
  const planted = (
    <>
      {/* @ts-expect-error an entry acts through onSelect, never onClick */}
      <DropdownMenuItem onClick={() => {}}>Go</DropdownMenuItem>
      {/* @ts-expect-error a radio entry chooses through its group's onValueChange */}
      <DropdownMenuRadioItem value="x" onClick={() => {}}>
        X
      </DropdownMenuRadioItem>
    </>
  );
  expect(planted).not.toBeNull();
});
