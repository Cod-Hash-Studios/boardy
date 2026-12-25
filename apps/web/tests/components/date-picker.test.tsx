import { expect, it } from "bun:test";
import type { Locale } from "@app/types";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DateTimeFormatOptions } from "next-intl";
import { useState } from "react";
import { DatePicker } from "@/components/date-picker";
import { appFormatter } from "@/i18n/formatting-locale";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

/** A day no test chooses, so no chosen day is also today. */
const now = new Date("2026-11-25T09:00:00Z");

const written = (iso: string, options: DateTimeFormatOptions, locale: Locale = "fr") =>
  appFormatter({ locale, timeZone: "UTC" }).dateTime(new Date(`${iso}T12:00:00Z`), options);

function Single({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="due">Due</label>
      <DatePicker
        control={{ id: "due", "aria-invalid": false, ref: () => {} }}
        value={value}
        onChange={setValue}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

it("takes a date typed in the locale's order and holds it in ISO, written back by the app's formatter", async () => {
  renderWithProviders(<Single />, { now });
  const field = screen.getByRole("textbox", { name: "Due" });
  expect(field.getAttribute("placeholder")).toBe(t("common.date.format"));

  await userEvent.type(field, "4/11/2026");
  await userEvent.tab();

  expect(screen.getByTestId("value").textContent).toBe("2026-11-04");
  expect((field as HTMLInputElement).value).toBe(
    written("2026-11-04", { day: "2-digit", month: "2-digit", year: "numeric" }),
  );
});

it("takes the eight digits a phone's keypad types, and says the format beside the placeholder", async () => {
  renderWithProviders(<Single />, { now });
  const field = screen.getByRole("textbox", { name: "Due" });
  // A placeholder is no longer read once something is typed.
  expect(field.getAttribute("aria-describedby")?.split(" ") ?? []).toContain("due-format");
  expect(document.getElementById("due-format")?.textContent).toBe(
    t("common.date.formatHint", { format: t("common.date.format") }),
  );

  await userEvent.type(field, "04112026");
  await userEvent.tab();
  expect(screen.getByTestId("value").textContent).toBe("2026-11-04");
});

it("keeps what was typed when it is no date, for the form's schema to refuse", async () => {
  renderWithProviders(<Single />, { now });
  const field = screen.getByRole("textbox", { name: "Due" });

  await userEvent.type(field, "31/02/2026");
  await userEvent.tab();

  expect(screen.getByTestId("value").textContent).toBe("31/02/2026");
  expect((field as HTMLInputElement).value).toBe("31/02/2026");
});

it("opens a dialog whose grid starts its weeks on the locale's first day, Monday in French and Sunday in English", async () => {
  renderWithProviders(<Single initial="2026-11-04" />, { now });
  await userEvent.click(
    screen.getByRole("button", {
      name: t("common.date.change", { date: written("2026-11-04", { dateStyle: "long" }) }),
    }),
  );

  const dialog = screen.getByRole("dialog", { name: t("common.ui.pickDate") });
  const grid = within(dialog).getByRole("grid", {
    name: written("2026-11-04", { month: "long", year: "numeric" }),
  });
  // 2026-11-02 is a Monday. react-day-picker hides the weekday row from the accessibility tree.
  expect(grid.querySelector("thead th")?.textContent).toBe(
    written("2026-11-02", { weekday: "short" }),
  );
  cleanup();

  // English weeks start on Sunday, 2026-11-01.
  renderWithProviders(<Single initial="2026-11-04" />, { locale: "en", now });
  await userEvent.click(
    screen.getByRole("button", {
      name: messageOf("en")("common.date.change", {
        date: written("2026-11-04", { dateStyle: "long" }, "en"),
      }),
    }),
  );
  expect(screen.getByRole("grid").querySelector("thead th")?.textContent).toBe(
    written("2026-11-01", { weekday: "short" }, "en"),
  );
});

it("moves through the grid by keyboard, chooses with Enter, and gives the focus back to its button", async () => {
  renderWithProviders(<Single initial="2026-11-04" />, { now });
  const button = screen.getByRole("button", {
    name: t("common.date.change", { date: written("2026-11-04", { dateStyle: "long" }) }),
  });
  await userEvent.click(button);

  const chosen = written("2026-11-04", { dateStyle: "full" });
  expect(document.activeElement?.getAttribute("aria-label")).toBe(
    t("common.date.day", { date: chosen, today: "no", selected: "yes" }),
  );
  await userEvent.keyboard("{ArrowDown}{Enter}");

  expect(screen.getByTestId("value").textContent).toBe("2026-11-11");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("button", {
      name: t("common.date.change", { date: written("2026-11-11", { dateStyle: "long" }) }),
    }),
  );
});

/** The extreme zones, apart from the device's pinned one (`tests/setup.ts`). */
for (const timeZone of ["Pacific/Honolulu", "Pacific/Kiritimati"]) {
  it(`holds the day typed and the day chosen in ${timeZone}`, async () => {
    renderWithProviders(<Single />, { now, timeZone });
    const field = screen.getByRole("textbox", { name: "Due" });
    await userEvent.type(field, "04/11/2026");
    await userEvent.tab();
    expect(screen.getByTestId("value").textContent).toBe("2026-11-04");

    await userEvent.click(screen.getByRole("button", { name: /^Changer la date/ }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("gridcell", { name: "20" }).querySelector("button") as HTMLElement,
    );
    expect(screen.getByTestId("value").textContent).toBe("2026-11-20");
  });
}
