import type { Page } from "@playwright/test";
import { readInvitationId } from "./db";
import { expect, test } from "./fixtures";
import { expectScreenInBothThemes, paths, t } from "./helpers";
import { PHONE } from "./viewports";

/** Each section, its address and the heading it opens on. */
const SECTIONS = [
  { section: "profile", path: paths.en.profile, heading: t("en", "account.profile") },
  {
    section: "preferences",
    path: paths.en.preferences,
    heading: t("en", "account.preferences.title"),
  },
  {
    section: "notifications",
    path: paths.en.notificationSettings,
    heading: t("en", "notifications.preferences.title"),
  },
  {
    section: "organization",
    path: paths.en.organizationSettings,
    heading: t("en", "organizations.general.title"),
  },
  {
    section: "members",
    path: paths.en.members,
    heading: t("en", "organizations.members.title"),
  },
  {
    section: "activity",
    path: paths.en.activity,
    heading: t("en", "common.settings.sections.activity"),
  },
] as const;

const surface = (page: Page) =>
  page.getByRole("dialog", { name: t("en", "common.settings.title") });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

for (const { section, path, heading: title } of SECTIONS) {
  test(`the settings' ${section} section is reached from their navigation and passes an accessibility audit in both themes`, async ({
    page,
    account: _account,
  }) => {
    await page.goto(paths.en.profile);
    await surface(page)
      .getByRole("navigation", { name: t("en", "common.settings.label") })
      .getByRole("link", { name: t("en", `common.settings.sections.${section}`) })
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
  await page.goto(`${paths.en.account}?from=bookmark`);
  await expect(page).toHaveURL(new RegExp(`${paths.en.profile}\\?from=bookmark$`));
  await expect(heading(page, t("en", "account.profile"))).toBeVisible();
  await page.goto(paths.en.organization);
  await expect(page).toHaveURL(new RegExp(`${paths.en.organizationSettings}$`));
  await page.goto(paths.en.settings);
  await expect(page).toHaveURL(new RegExp(`${paths.en.profile}$`));
});

test("Back closes the settings whichever sections were opened, and so do Escape and the close button", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.en.dashboard);
  const open = async () => {
    await page
      .getByRole("button", { name: new RegExp(`, ${t("en", "common.nav.account")}$`) })
      .click();
    await page.getByRole("menuitem", { name: t("en", "common.nav.settings") }).click();
    await expect(surface(page)).toBeVisible();
  };
  const link = (section: string) =>
    surface(page).getByRole("link", { name: t("en", `common.settings.sections.${section}`) });

  await open();
  await link("preferences").click();
  await expect(page).toHaveURL(new RegExp(`${paths.en.preferences}$`));
  await link("members").click();
  await expect(page).toHaveURL(new RegExp(`${paths.en.members}$`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${paths.en.dashboard}$`));
  await expect(surface(page)).toHaveCount(0);

  await open();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`${paths.en.dashboard}$`));

  await open();
  await surface(page)
    .getByRole("button", { name: t("en", "common.settings.close") })
    .click();
  await expect(page).toHaveURL(new RegExp(`${paths.en.dashboard}$`));
  await expect(surface(page)).toHaveCount(0);
});

test("a settings section opened from nowhere in the app closes onto the dashboard", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.en.preferences);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`${paths.en.dashboard}$`));
});

test("on a phone the settings fill the screen, their sections in a menu on the one shown", async ({
  page,
  account: _account,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(paths.en.profile);
  // Measured once its entrance, a zoom from 95 %, has played.
  await expect
    .poll(async () => {
      const box = await surface(page).boundingBox();
      return [box?.x, box?.y, box?.width].map((value) => Math.round(value ?? -1));
    })
    .toEqual([0, 0, PHONE.width]);
  await surface(page)
    .getByRole("button", { name: new RegExp(`^${t("en", "account.profile")}`) })
    .click();
  await page.getByRole("menuitem", { name: t("en", "common.settings.sections.members") }).click();
  await expect(page).toHaveURL(new RegExp(`${paths.en.members}$`));
  await expect(heading(page, t("en", "organizations.members.title"))).toBeVisible();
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
  await memberPage.goto(paths.en.members);
  await expect(memberPage.getByRole("table").getByText(account.email)).toBeVisible();
  const nav = surface(memberPage).getByRole("navigation", {
    name: t("en", "common.settings.label"),
  });
  await expect(
    nav.getByRole("link", { name: t("en", "common.settings.sections.activity") }),
  ).toHaveCount(0);
  await memberPage.goto(paths.en.activity);
  await expect(memberPage.getByText(t("en", "common.settings.notAllowed.title"))).toBeVisible();
});
