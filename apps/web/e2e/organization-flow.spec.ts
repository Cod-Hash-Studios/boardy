import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { paths, t } from "./helpers";

/** A row's menu in the members' or the invitations' table, by the name it is announced with. */
async function rowAction(page: Page, rowName: string, action: string): Promise<void> {
  await page
    .getByRole("main")
    .getByRole("table")
    .getByRole("button", { name: t("en", "common.table.actionsFor").replace("{name}", rowName) })
    .click();
  await page.getByRole("menuitem", { name: action }).click();
}

async function confirm(page: Page, label: string): Promise<void> {
  await page.getByRole("alertdialog").getByRole("button", { name: label }).click();
}

async function invite(page: Page, email: string): Promise<void> {
  await page.getByRole("button", { name: t("en", "organizations.invite.submit") }).click();
  // Named: the settings are a dialog too, under it.
  const dialog = page.getByRole("dialog", { name: t("en", "organizations.invite.title") });
  await dialog.getByLabel(t("en", "organizations.invite.emailLabel")).fill(email);
  await dialog.getByRole("button", { name: t("en", "organizations.invite.submit") }).click();
  await expect(dialog).toBeHidden();
}

/** The invited person accepts from their dashboard, where the invitation waits. */
async function acceptOnDashboard(page: Page, organization: string): Promise<void> {
  await page.goto(paths.en.dashboard);
  await page
    .getByRole("button", {
      name: t("en", "organizations.received.acceptLabel").replace("{organization}", organization),
    })
    .click();
  await expect(
    page.getByText(
      t("en", "organizations.received.joined").replace("{organization}", organization),
    ),
  ).toBeVisible();
}

const membersTable = (page: Page): Locator => page.getByRole("main").getByRole("table").first();

test("two people through an organization's whole life: invited, joined, managed, gone", async ({
  page,
  account,
  signUp,
  newContext,
  unique,
}) => {
  test.slow();
  const acme = account.organization?.name ?? "";
  const memberContext = await newContext();
  const member = await signUp({ name: "Maya Member", organization: null }, memberContext);
  const memberPage = await memberContext.newPage();

  // Invited from the members' section.
  await page.goto(paths.en.members);
  await invite(page, member.email);

  // Seen and accepted in the app, the organization then active and a switcher to move between both.
  await acceptOnDashboard(memberPage, acme);
  const switcher = memberPage.getByRole("button", {
    name: new RegExp(t("en", "organizations.switcher.label")),
  });
  await expect(switcher).toContainText(acme);
  await switcher.click();
  await expect(memberPage.getByRole("menuitemradio")).toHaveCount(2);
  await memberPage.keyboard.press("Escape");

  // Made an admin.
  await page.reload();
  await rowAction(page, member.name, t("en", "organizations.members.changeRole"));
  const roleDialog = page.getByRole("dialog", {
    name: t("en", "organizations.members.changeRole"),
  });
  await roleDialog.getByRole("radio", { name: t("en", "organizations.roles.admin") }).click();
  await roleDialog.getByRole("button", { name: t("en", "organizations.members.save") }).click();
  await expect(roleDialog).toBeHidden();
  await expect(
    membersTable(page).getByText(t("en", "organizations.roles.admin")).first(),
  ).toBeVisible();

  // An invitation sent again, from the members' section, which lists the pending ones.
  const pending = `${unique("pending")}@example.com`;
  await invite(page, pending);
  await rowAction(page, pending, t("en", "organizations.invitations.resend"));
  await expect(
    page.getByText(t("en", "organizations.invitations.resent").replace("{email}", pending)),
  ).toBeVisible();
  await page.getByRole("link", { name: t("en", "common.settings.sections.members") }).click();

  // Removed.
  await rowAction(page, member.name, t("en", "organizations.members.remove"));
  await confirm(page, t("en", "organizations.members.remove"));
  await expect(membersTable(page).getByText(member.name)).toHaveCount(0);

  // Invited again, joined again, then leaves on their own, back in their own organization.
  await invite(page, member.email);
  await acceptOnDashboard(memberPage, acme);
  await memberPage.goto(paths.en.members);
  await rowAction(memberPage, member.name, t("en", "organizations.members.leave"));
  await confirm(memberPage, t("en", "organizations.members.leave"));
  await expect(memberPage).toHaveURL(new RegExp(`${paths.en.dashboard}$`));
  await expect(
    memberPage.getByRole("heading", { level: 1, name: t("en", "start.arrival.title") }),
  ).toBeVisible();
  await expect(switcher).not.toContainText(acme);

  await page.getByRole("link", { name: t("en", "common.settings.sections.organization") }).click();
  const deleteDialog = async (name: string) => {
    await page.getByRole("button", { name: t("en", "organizations.delete.open") }).click();
    const dialog = page.getByRole("dialog", {
      name: t("en", "organizations.delete.title").replace("{name}", name),
    });
    await dialog
      .getByLabel(t("en", "organizations.delete.confirmLabel").replace("{name}", name))
      .fill(name);
    await dialog.getByRole("button", { name: t("en", "organizations.delete.submit") }).click();
    return dialog;
  };
  // Another, made active at once, is then deleted, and the owner lands back in Acme.
  const second = unique("Second");
  await page.getByRole("button", { name: t("en", "organizations.create.open") }).click();
  const createDialog = page.getByRole("dialog", { name: t("en", "organizations.create.title") });
  await createDialog.getByLabel(t("en", "organizations.create.name")).fill(second);
  await createDialog.getByRole("button", { name: t("en", "organizations.create.submit") }).click();
  await expect(createDialog).toBeHidden();
  await expect(page.getByLabel(t("en", "organizations.settings.name"))).toHaveValue(second);

  await deleteDialog(second);
  await expect(page).toHaveURL(new RegExp(`${paths.en.dashboard}$`));
  await expect(
    page.getByRole("button", { name: new RegExp(t("en", "organizations.switcher.label")) }),
  ).toContainText(acme);
});
