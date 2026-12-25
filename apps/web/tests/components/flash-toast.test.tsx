import { expect, it, spyOn } from "bun:test";
import { act, screen } from "@testing-library/react";
import { FlashToast } from "@/components/flash-toast";
import { useListPreferences } from "@/stores/list-preferences";
import { asWritten, messageOf, renderWithProviders } from "../helpers/render";
import { afterZeroDelayTimers } from "../helpers/timers";

const t = messageOf();

// Every render here is under StrictMode, which runs an effect, its cleanup, then the effect again.

it("shows the notice a known flash names", async () => {
  renderWithProviders(<FlashToast />, { search: "?flash=deleted" });
  expect(await screen.findByText(t("common.flash.accountDeleted"), asWritten)).toBeTruthy();
});

it("resets every store, the account's too, once the account is deleted", async () => {
  useListPreferences.getState().setCompact(true);
  renderWithProviders(<FlashToast />, { search: "?flash=deleted" });
  await screen.findByText(t("common.flash.accountDeleted"), asWritten);
  expect(useListPreferences.getState().compact).toBe(false);
});

it("says an address change is confirmed, not done, after its first link", async () => {
  renderWithProviders(<FlashToast />, {
    search: "?flash=emailChanged&emailChange=confirmed",
  });
  expect(await screen.findByText(t("common.flash.emailChangeConfirmed"), asWritten)).toBeTruthy();
  expect(screen.queryByText(t("common.flash.emailChanged"), asWritten)).toBeNull();
});

it("says an address change did not happen when its last link was opened outside the account", async () => {
  // Signed out or in another account, the API answers `UNAUTHORIZED`.
  renderWithProviders(<FlashToast />, {
    search: "?flash=emailChanged&error=UNAUTHORIZED",
  });
  expect(await screen.findByText(t("common.flash.emailChangeSignIn"), asWritten)).toBeTruthy();
  expect(screen.queryByText(t("common.flash.emailChanged"), asWritten)).toBeNull();
});

it("says an address change did not happen when its link was invalid or expired", async () => {
  renderWithProviders(<FlashToast />, {
    search: "?flash=emailChanged&error=TOKEN_EXPIRED",
  });
  expect(await screen.findByText(t("common.flash.emailChangeFailed"), asWritten)).toBeTruthy();
  expect(screen.queryByText(t("common.flash.emailChanged"), asWritten)).toBeNull();
});

it("takes the flash and what it was read with out of the address once shown, keeping the rest of it", async () => {
  // Left in, a reload or a shared link would show the notice again.
  window.history.pushState(
    {},
    "",
    "/fr/compte?flash=emailChanged&emailChange=confirmed&tab=profile#email",
  );
  renderWithProviders(<FlashToast />, {
    search: "?flash=emailChanged&emailChange=confirmed&tab=profile",
  });
  expect(await screen.findByText(t("common.flash.emailChangeConfirmed"), asWritten)).toBeTruthy();
  expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
    "/fr/compte?tab=profile#email",
  );
});

it("ignores a flash that names a property every object has", async () => {
  // A lookup on a plain object would find Object's own members.
  const reported = spyOn(console, "error").mockImplementation(() => {});
  renderWithProviders(<FlashToast />, { search: "?flash=constructor" });
  // The component defers a known flash's toast to the next turn.
  await act(afterZeroDelayTimers);
  expect(reported).not.toHaveBeenCalled();
});
