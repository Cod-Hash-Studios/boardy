import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { paths, t } from "./helpers";

/** A row's menu in the members' or the invitations' table, by the name it is announced with. */
async function rowAction(page: Page, rowName: string, action: string): Promise<void> {
  await page
    .getByRole("main")
    .getByRole("table")
    .getByRole("button", { name: t("fr", "common.table.actionsFor").replace("{name}", rowName) })
    .click();
  await page.getByRole("menuitem", { name: action }).click();
}

async function confirm(page: Page, label: string): Promise<void> {
  await page.getByRole("alertdialog").getByRole("button", { name: label }).click();
}

async function invite(page: Page, email: string): Promise<void> {
  await page.getByRole("button", { name: t("fr", "organizations.invite.submit") }).click();
  // Named: the settings are a dialog too, under it.
  const dialog = page.getByRole("dialog", { name: t("fr", "organizations.invite.title") });
  await dialog.getByLabel(t("fr", "organizations.invite.emailLabel")).fill(email);
  await dialog.getByRole("button", { name: t("fr", "organizations.invite.submit") }).click();
  await expect(dialog).toBeHidden();
}

/** The invited person accepts from their dashboard, where the invitation waits. */
async function acceptOnDashboard(page: Page, organization: string): Promise<void> {
  await page.goto(paths.fr.dashboard);
  await page
    .getByRole("button", {
      name: t("fr", "organizations.received.acceptLabel").replace("{organization}", organization),
    })
    .click();
  await expect(
    page.getByText(
      t("fr", "organizations.received.joined").replace("{organization}", organization),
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
  await page.goto(paths.fr.members);
  await invite(page, member.email);

  // Seen and accepted in the app, the organization then active and a switcher to move between both.
  await acceptOnDashboard(memberPage, acme);
  await expect(memberPage.getByRole("main").getByText(acme).first()).toBeVisible();
  await memberPage
    .getByRole("button", { name: new RegExp(t("fr", "organizations.switcher.label")) })
    .click();
  await expect(memberPage.getByRole("menuitemradio")).toHaveCount(2);
  await memberPage.keyboard.press("Escape");

  // Made an admin.
  await page.reload();
  await rowAction(page, member.name, t("fr", "organizations.members.changeRole"));
  const roleDialog = page.getByRole("dialog", {
    name: t("fr", "organizations.members.changeRole"),
  });
  await roleDialog.getByRole("radio", { name: t("fr", "organizations.roles.admin") }).click();
  await roleDialog.getByRole("button", { name: t("fr", "organizations.members.save") }).click();
  await expect(roleDialog).toBeHidden();
  await expect(
    membersTable(page).getByText(t("fr", "organizations.roles.admin")).first(),
  ).toBeVisible();

  // An invitation sent again, from the members' section, which lists the pending ones.
  const pending = `${unique("pending")}@example.com`;
  await invite(page, pending);
  await rowAction(page, pending, t("fr", "organizations.invitations.resend"));
  await expect(
    page.getByText(t("fr", "organizations.invitations.resent").replace("{email}", pending)),
  ).toBeVisible();
  await page.getByRole("link", { name: t("fr", "common.settings.sections.members") }).click();

  // Removed.
  await rowAction(page, member.name, t("fr", "organizations.members.remove"));
  await confirm(page, t("fr", "organizations.members.remove"));
  await expect(membersTable(page).getByText(member.name)).toHaveCount(0);

  // Invited again, joined again, then leaves on their own, back in their own organization.
  await invite(page, member.email);
  await acceptOnDashboard(memberPage, acme);
  await memberPage.goto(paths.fr.members);
  await rowAction(memberPage, member.name, t("fr", "organizations.members.leave"));
  await confirm(memberPage, t("fr", "organizations.members.leave"));
  await expect(memberPage).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));
  await expect(
    memberPage.getByRole("heading", { level: 1, name: t("fr", "dashboard.title") }),
  ).toBeVisible();
  await expect(memberPage.getByRole("main").getByText(acme)).toHaveCount(0);

  await page.getByRole("link", { name: t("fr", "common.settings.sections.organization") }).click();
  const deleteDialog = async (name: string) => {
    await page.getByRole("button", { name: t("fr", "organizations.delete.open") }).click();
    const dialog = page.getByRole("dialog", {
      name: t("fr", "organizations.delete.title").replace("{name}", name),
    });
    await dialog
      .getByLabel(t("fr", "organizations.delete.confirmLabel").replace("{name}", name))
      .fill(name);
    await dialog.getByRole("button", { name: t("fr", "organizations.delete.submit") }).click();
    return dialog;
  };
  // Another, made active at once, is then deleted, and the owner lands back in Acme.
  const second = unique("Second");
  await page.getByRole("button", { name: t("fr", "organizations.create.open") }).click();
  const createDialog = page.getByRole("dialog", { name: t("fr", "organizations.create.title") });
  await createDialog.getByLabel(t("fr", "organizations.create.name")).fill(second);
  await createDialog.getByRole("button", { name: t("fr", "organizations.create.submit") }).click();
  await expect(createDialog).toBeHidden();
  await expect(page.getByLabel(t("fr", "organizations.settings.name"))).toHaveValue(second);

  await deleteDialog(second);
  await expect(page).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));
  await expect(page.getByRole("main").getByText(acme).first()).toBeVisible();
});
