import { describe, expect, it } from "bun:test";
import { usersKeys } from "@app/data/modules/users/keys";
import { problemDetails } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UserMenu } from "@/app/[locale]/(app)/_components/user-menu";
import { SidebarProvider } from "@/components/ui/sidebar";
import { answerFetch } from "../../helpers/fetch";
import { profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

async function signOutFromMenu() {
  await userEvent.click(
    screen.getByRole("button", { name: new RegExp(`, ${t("common.nav.account")}$`) }),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: t("common.signOut") }));
}

it("stays signed in, and says so, when the sign-out does not reach the server", async () => {
  // The API is down, so the proxy answers 503 and the session cookie stays valid.
  answerFetch(async () =>
    Response.json(
      problemDetails({
        code: "SERVICE_UNAVAILABLE",
        detail: "The API is unreachable",
      }),
      { status: 503 },
    ),
  );
  const queryClient = signedInCache(profile());
  const { router } = renderWithProviders(
    <SidebarProvider>
      <UserMenu />
    </SidebarProvider>,
    { queryClient },
  );

  await signOutFromMenu();

  expect(await screen.findByText(t("auth.errors.unavailable"))).toBeTruthy();
  expect(router).toEqual([]);
  expect(queryClient.getQueryData<UserProfileDTO>(usersKeys.profile())).toEqual(profile());
});

it("clears what this browser holds and leaves once the session is ended", async () => {
  answerFetch(async () => Response.json({ success: true }));
  const queryClient = signedInCache(profile());
  const { router } = renderWithProviders(
    <SidebarProvider>
      <UserMenu />
    </SidebarProvider>,
    { queryClient },
  );

  await signOutFromMenu();

  await waitFor(() => expect(router).toContainEqual({ method: "refresh" }));
  expect(router[0]?.method).toBe("push");
  expect(queryClient.getQueryData(usersKeys.profile())).toBeUndefined();
});

it("shows who is signed in on its trigger, their name and email, named by what it shows", () => {
  const person = profile();
  renderWithProviders(
    <SidebarProvider>
      <UserMenu />
    </SidebarProvider>,
    { queryClient: signedInCache(person) },
  );

  // WCAG 2.5.3: the visible name and email open the accessible name.
  const trigger = screen.getByRole("button", { name: new RegExp(`, ${t("common.nav.account")}$`) });
  expect(trigger.textContent).toContain(person.email);
  expect(
    screen.getByRole("button", {
      name: (name) =>
        name.replace(/\s+/g, "").startsWith(`${person.name}${person.email}`.replace(/\s+/g, "")),
    }),
  ).toBe(trigger);
});

async function openMenuOf(role: "admin" | "user") {
  renderWithProviders(
    <SidebarProvider>
      <UserMenu />
    </SidebarProvider>,
    { queryClient: signedInCache(profile({ role, name: "Ada Lovelace" })) },
  );
  await userEvent.click(
    screen.getByRole("button", { name: new RegExp(`, ${t("common.nav.account")}$`) }),
  );
  await screen.findByRole("menu");
}

describe("the person's menu", () => {
  it("opens the operator area to a platform admin", async () => {
    await openMenuOf("admin");
    const admin = screen.getByRole("menuitem", { name: t("common.nav.admin") });
    expect(admin.getAttribute("href")).toBe("/fr/admin");
  });

  // An organization's owner, admin or member holds the platform role `user`:
  // a role in an organization opens nothing of the operator area.
  for (const who of ["an organization's owner", "an organization's admin", "a member"])
    it(`shows no way into the operator area to ${who}`, async () => {
      await openMenuOf("user");
      expect(
        screen.getByRole("menuitem", { name: t("common.nav.settings") }).getAttribute("href"),
      ).toBe("/fr/parametres/profil");
      expect(screen.queryByRole("menuitem", { name: t("common.nav.admin") })).toBeNull();
    });

  it("offers the settings, the scheme, the language and the sign-out", async () => {
    await openMenuOf("user");
    const entries = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(entries).toContain(t("common.signOut"));
    expect(entries).toContain(t("common.locale.label"));
    // The scheme is a submenu, its three choices one step in.
    await userEvent.click(screen.getByRole("menuitem", { name: t("common.theme.label") }));
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(3);
  });
});
