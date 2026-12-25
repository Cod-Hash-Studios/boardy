import { expect, it } from "bun:test";
import { screen, waitFor, within } from "@testing-library/react";
import { SettingsNav } from "@/app/[locale]/(app)/settings/_components/settings-nav";
import { answerFetch } from "../helpers/fetch";
import { fullOrganization, ORGANIZATION_A, profile, signedInCache } from "../helpers/fixtures";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();
const section = (name: string) => t(`common.settings.sections.${name}`);

function renderAs(role: "owner" | "admin" | "editor") {
  const user = profile({ activeOrganizationId: ORGANIZATION_A });
  answerFetch(async () => {
    const organization = fullOrganization(ORGANIZATION_A, "Acme", user);
    const [member] = organization.members as { role: string }[];
    if (member) member.role = role;
    return Response.json(organization);
  });
  const result = renderWithProviders(<SettingsNav />, {
    queryClient: signedInCache(user),
    pathname: "/fr/parametres/profil",
  });
  const nav = within(screen.getByRole("navigation", { name: t("common.settings.label") }));
  return { ...result, nav };
}

it("lists the account's sections, then the organization's, each group under its title", async () => {
  const { nav } = renderAs("owner");
  const titles = [...document.querySelectorAll("nav p")].map((title) => title.textContent);
  expect(titles).toEqual([
    t("common.settings.groups.account"),
    t("common.settings.groups.organization"),
  ]);
  await nav.findByRole("link", { name: section("activity") });
  expect(nav.getAllByRole("link").map((link) => link.textContent)).toEqual(
    [
      "profile",
      "preferences",
      "notifications",
      "organization",
      "members",
      "agents",
      "activity",
      "archives",
    ].map(section),
  );
});

// That a section replaces the last in the history, so Back leaves the settings, is the
// end-to-end suite's: Next's `Link` navigates through no router a test can stand in for.
it("marks the section shown and links each to its address", () => {
  const { nav } = renderAs("owner");
  const profileLink = nav.getByRole("link", { name: section("profile") });
  expect(profileLink.getAttribute("aria-current")).toBe("page");
  expect(nav.getByRole("link", { name: section("preferences") }).getAttribute("href")).toBe(
    "/fr/parametres/preferences",
  );
  expect(
    nav.getByRole("link", { name: section("preferences") }).getAttribute("aria-current"),
  ).toBeNull();
});

it("shows the activity to who may open it alone", async () => {
  const admin = renderAs("admin");
  const activity = await admin.nav.findByRole("link", { name: section("activity") });
  expect(activity.getAttribute("href")).toBe("/fr/parametres/activite");
  admin.unmount();

  const { nav } = renderAs("editor");
  // Once the role is read, which the organization's own sections wait for.
  await waitFor(() => expect(nav.getAllByRole("link")).toHaveLength(6));
  expect(nav.queryByRole("link", { name: section("activity") })).toBeNull();
  // ARC-05: an editor restores what was deleted.
  expect(nav.getByRole("link", { name: section("archives") })).not.toBeNull();
});
