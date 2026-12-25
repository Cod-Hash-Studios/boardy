import { afterEach, expect, it } from "bun:test";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AccountPreferences } from "@/modules/account/components/account-preferences";
import { useDesktopApp } from "@/stores/desktop-app";
import { profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

afterEach(() => useDesktopApp.getState().reset());

it("offers the desktop app's links only where the app is known, on or off", async () => {
  renderWithProviders(<AccountPreferences />, { queryClient: signedInCache(profile()) });
  const name = t("account.preferences.desktopLinks");
  expect(screen.queryByRole("switch", { name })).toBeNull();
  act(() => useDesktopApp.getState().found());
  const links = screen.getByRole("switch", { name });
  expect(links.getAttribute("aria-checked")).toBe("true");
  await userEvent.click(links);
  expect(useDesktopApp.getState().opens).toBe(false);
  await userEvent.click(screen.getByRole("switch", { name }));
  expect(useDesktopApp.getState().opens).toBe(true);
});
