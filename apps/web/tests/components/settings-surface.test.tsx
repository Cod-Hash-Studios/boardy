import { expect, it } from "bun:test";
import { fireEvent, screen, waitForElementToBeRemoved } from "@testing-library/react";
import { SettingsSurface } from "@/app/[locale]/(app)/settings/_components/settings-surface";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { answerFetch } from "../helpers/fetch";
import { fullOrganization, ORGANIZATION_A, profile, signedInCache } from "../helpers/fixtures";
import { renderWithProviders } from "../helpers/render";

function opened() {
  const user = profile({ activeOrganizationId: ORGANIZATION_A });
  answerFetch(async () => Response.json(fullOrganization(ORGANIZATION_A, "Acme", user)));
  return renderWithProviders(
    <SettingsSurface>
      <DropdownMenu>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>One</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsSurface>,
    { queryClient: signedInCache(user), pathname: "/settings/profile" },
  );
}

it("closes on Escape, even once the focus is on nothing", () => {
  const { router } = opened();
  (document.activeElement as HTMLElement).blur();
  expect(document.activeElement).toBe(document.body);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(router).toHaveLength(1);
});

it("leaves Escape to a menu open over it, wherever the focus is", async () => {
  const { router } = opened();
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  const item = await screen.findByRole("menuitem", { name: "One" });
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(router).toEqual([]);
  await waitForElementToBeRemoved(item);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(router).toHaveLength(1);
});
