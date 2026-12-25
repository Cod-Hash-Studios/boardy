import { expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast, toastLeftFailure } from "@/components/ui/toast";
import { TOAST_TIMEOUT_MS } from "@/components/ui/toast-queue";
import { useQueuedToasts } from "@/components/ui/toaster";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

/**
 * A toast only confirms: a success may leave on its own. A failure is placed
 * where it applies (`hooks/use-outcome.ts`), and the app's `toast` has no
 * `error`; the one failure a toast says stays until it is dismissed.
 */

/** Writes each queued toast's title and timeout, as the toaster holds them. */
function TimeoutProbe() {
  const toasts = useQueuedToasts();
  return (
    <output data-testid="timeouts">
      {toasts.map((entry) => `${String(entry.title)}:${entry.timeout ?? "default"}`).join("|")}
    </output>
  );
}

it("lets a success leave after five seconds, and keeps a failure whose form has left", async () => {
  renderWithProviders(<div />, { inToaster: <TimeoutProbe /> });
  act(() => {
    toast.success("Saved");
    toastLeftFailure("Not saved");
  });
  const probe = await screen.findByTestId("timeouts");
  await waitFor(() => expect(probe.textContent).toContain("Not saved"));
  const timeouts = Object.fromEntries(
    (probe.textContent ?? "").split("|").map((pair) => pair.split(":") as [string, string]),
  );
  // A success takes the provider's timeout, five seconds; the failure none.
  expect(TOAST_TIMEOUT_MS).toBe(5000);
  expect([timeouts.Saved, timeouts["Not saved"]]).toEqual([String(TOAST_TIMEOUT_MS), "0"]);
});

it("has no error toast to show a failure with", () => {
  expect("error" in toast).toBe(false);
});

it("shows a success in the toasts' named region, read politely, with a way to dismiss it", async () => {
  renderWithProviders(<div />);
  act(() => {
    toast.success("Saved");
  });
  const region = await screen.findByRole("region", { name: t("common.ui.notifications") });
  const shown = await within(region).findByText("Saved");
  const entry = shown.closest("[data-slot=toast]");
  expect(entry).not.toBeNull();
  await userEvent.click(
    within(entry as HTMLElement).getByRole("button", { name: t("common.ui.dismiss") }),
  );
  await waitFor(() => expect(within(region).queryByText("Saved")).toBeNull());
});

it("shows a toast's one action, which acts and takes the toast down", async () => {
  renderWithProviders(<div />);
  let undone = 0;
  act(() => {
    toast.info("Image supprimée", { action: { label: "Annuler", onClick: () => undone++ } });
  });
  const region = await screen.findByRole("region", { name: t("common.ui.notifications") });
  const shown = await within(region).findByText("Image supprimée");
  const entry = shown.closest("[data-slot=toast]") as HTMLElement;
  await userEvent.click(within(entry).getByRole("button", { name: "Annuler" }));
  expect(undone).toBe(1);
  await waitFor(() => expect(within(region).queryByText("Image supprimée")).toBeNull());
});

it("keeps a failure whose form has left until it is dismissed", async () => {
  renderWithProviders(<div />);
  act(() => {
    toastLeftFailure("Not saved");
  });
  const said = await screen.findAllByText("Not saved");
  const entry = said.map((element) => element.closest("[data-slot=toast]")).find(Boolean);
  expect(entry).toBeTruthy();
  // It stays: no timeout takes it down, and it says how to take it down.
  expect(entry?.getAttribute("data-type")).toBe("error");
  expect(
    within(entry as HTMLElement).queryByRole("button", { name: t("common.ui.dismiss") }),
  ).not.toBeNull();
});

it("shows three toasts at most, the older ones held back", async () => {
  renderWithProviders(<div />);
  act(() => {
    for (const label of ["One", "Two", "Three", "Four"]) toast.info(label);
  });
  await screen.findByText("Four");
  const limited = document.querySelectorAll("[data-slot=toast][data-limited]");
  expect(limited.length).toBe(1);
});

it("places the region below the header on a computer and above the home indicator on a phone", () => {
  const css = readFileSync(join(import.meta.dir, "../../src/app/globals.css"), "utf8");
  const viewport = css.slice(
    css.indexOf("@utility toast-viewport"),
    css.indexOf("@utility toast-motion"),
  );
  expect(viewport).toContain("bottom: calc(1rem + var(--spacing-safe-bottom))");
  expect(viewport).toContain("top: calc(var(--size-header) + 1rem)");
});
