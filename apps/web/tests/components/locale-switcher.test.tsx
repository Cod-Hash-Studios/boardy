import { expect, it } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

it("switches the language on the same page, with the same view", async () => {
  const { router } = renderWithProviders(<LocaleSwitcher />, {
    pathname: "/fr/admin/utilisateurs",
    search: "?search=ana&page=2",
  });

  await userEvent.click(screen.getByRole("button", { name: t("common.locale.label") }));
  await userEvent.click(await screen.findByRole("menuitemradio", { name: t("common.locale.en") }));

  await waitFor(() => expect(router).toHaveLength(1));
  expect(router[0]?.method).toBe("replace");
  const target = new URL(router[0]?.href ?? "", "http://localhost:3000");
  expect(target.pathname).toBe("/en/admin/users");
  expect(Object.fromEntries(target.searchParams)).toEqual({ search: "ana", page: "2" });
});

it("stays on the page, in its language, when the account's language could not be saved", async () => {
  // A replaced page would lose the banner that says the save failed.
  let refused = false;
  const refuse = async () => {
    refused = true;
    return false;
  };
  const { router } = renderWithProviders(<LocaleSwitcher onChange={refuse} />, {
    pathname: "/fr/admin/utilisateurs",
  });
  await userEvent.click(screen.getByRole("button", { name: t("common.locale.label") }));
  await userEvent.click(await screen.findByRole("menuitemradio", { name: t("common.locale.en") }));
  await waitFor(() => expect(refused).toBe(true));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: t("common.locale.label") }).getAttribute("aria-busy"),
    ).not.toBe("true"),
  );
  expect(router).toEqual([]);
});
