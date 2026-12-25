import type { Page } from "@playwright/test";
import { readInvitationId } from "./db";
import { expect, test } from "./fixtures";
import { expectScreenInBothThemes, paths, t } from "./helpers";
import { PHONE } from "./viewports";

/** Each section, its address and the heading it opens on. */
const SECTIONS = [
  { section: "profile", path: paths.fr.profile, heading: t("fr", "account.profile") },
  {
    section: "preferences",
    path: paths.fr.preferences,
    heading: t("fr", "account.preferences.title"),
  },
  {
    section: "notifications",
    path: paths.fr.notificationSettings,
    heading: t("fr", "notifications.preferences.title"),
  },
  {
    section: "organization",
    path: paths.fr.organizationSettings,
    heading: t("fr", "organizations.general.title"),
  },
  {
    section: "members",
    path: paths.fr.members,
    heading: t("fr", "organizations.members.title"),
  },
  {
    section: "activity",
    path: paths.fr.activity,
    heading: t("fr", "common.settings.sections.activity"),
  },
] as const;

const surface = (page: Page) =>
  page.getByRole("dialog", { name: t("fr", "common.settings.title") });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

for (const { section, path, heading: title } of SECTIONS) {
  test(`the settings' ${section} section is reached from their navigation and passes an accessibility audit in both themes`, async ({
    page,
    account: _account,
  }) => {
    await page.goto(paths.fr.profile);
    await surface(page)
      .getByRole("navigation", { name: t("fr", "common.settings.label") })
      .getByRole("link", { name: t("fr", `common.settings.sections.${section}`) })
      .click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(heading(page, title)).toBeVisible();
    await expectScreenInBothThemes(page, {
      reach: () => expect(heading(page, title)).toBeVisible(),
    });
  });
}

test("the account's and the organization's old addresses open their settings, the query kept", async ({
  page,
  account: _account,
}) => {
  await page.goto(`${paths.fr.account}?from=bookmark`);
  await expect(page).toHaveURL(new RegExp(`${paths.fr.profile}\\?from=bookmark$`));
  await expect(heading(page, t("fr", "account.profile"))).toBeVisible();
  await page.goto(paths.fr.organization);
  await expect(page).toHaveURL(new RegExp(`${paths.fr.organizationSettings}$`));
  await page.goto(paths.fr.settings);
  await expect(page).toHaveURL(new RegExp(`${paths.fr.profile}$`));
});

test("Back closes the settings whichever sections were opened, and so do Escape and the close button", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.fr.dashboard);
  const open = async () => {
    await page
      .getByRole("button", { name: new RegExp(`, ${t("fr", "common.nav.account")}$`) })
      .click();
    await page.getByRole("menuitem", { name: t("fr", "common.nav.settings") }).click();
    await expect(surface(page)).toBeVisible();
  };
  const link = (section: string) =>
    surface(page).getByRole("link", { name: t("fr", `common.settings.sections.${section}`) });

  await open();
  await link("preferences").click();
  await expect(page).toHaveURL(new RegExp(`${paths.fr.preferences}$`));
  await link("members").click();
  await expect(page).toHaveURL(new RegExp(`${paths.fr.members}$`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));
  await expect(surface(page)).toHaveCount(0);

  await open();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));

  await open();
  await surface(page)
    .getByRole("button", { name: t("fr", "common.settings.close") })
    .click();
  await expect(page).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));
  await expect(surface(page)).toHaveCount(0);
});

test("a settings section opened from nowhere in the app closes onto the dashboard", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.fr.preferences);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));
});

test("on a phone the settings fill the screen, their sections in a menu on the one shown", async ({
  page,
  account: _account,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(paths.fr.profile);
  // Measured once its entrance, a zoom from 95 %, has played.
  await expect
    .poll(async () => {
      const box = await surface(page).boundingBox();
      return [box?.x, box?.y, box?.width].map((value) => Math.round(value ?? -1));
    })
    .toEqual([0, 0, PHONE.width]);
  await surface(page)
    .getByRole("button", { name: new RegExp(`^${t("fr", "account.profile")}`) })
    .click();
  await page.getByRole("menuitem", { name: t("fr", "common.settings.sections.members") }).click();
  await expect(page).toHaveURL(new RegExp(`${paths.fr.members}$`));
  await expect(heading(page, t("fr", "organizations.members.title"))).toBeVisible();
});

test("a member's settings hold no activity, and its address says why", async ({
  page,
  account,
  signUp,
  newContext,
  baseURL,
}) => {
  const memberContext = await newContext();
  const member = await signUp({ name: "Maya Member", organization: null }, memberContext);
  const origin = { origin: new URL(baseURL ?? "").origin };
  const invited = await page.request.post("/api/auth/organization/invite-member", {
    data: { email: member.email, role: "editor" },
    headers: origin,
  });
  expect(invited.status()).toBe(200);
  const accepted = await memberContext.request.post("/api/auth/organization/accept-invitation", {
    data: { invitationId: await readInvitationId(member.email) },
    headers: origin,
  });
  expect(accepted.status()).toBe(200);

  const memberPage = await memberContext.newPage();
  await memberPage.goto(paths.fr.members);
  await expect(memberPage.getByRole("table").getByText(account.email)).toBeVisible();
  const nav = surface(memberPage).getByRole("navigation", {
    name: t("fr", "common.settings.label"),
  });
  await expect(
    nav.getByRole("link", { name: t("fr", "common.settings.sections.activity") }),
  ).toHaveCount(0);
  await memberPage.goto(paths.fr.activity);
  await expect(memberPage.getByText(t("fr", "common.settings.notAllowed.title"))).toBeVisible();
});
