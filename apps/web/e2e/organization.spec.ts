import IDENTITY from "@app/types/identity" with { type: "json" };
import { expireInvitation, readInvitationId } from "./db";
import { expect, test } from "./fixtures";
import { paths, signInWithOtp, t } from "./helpers";

/** Sends an invitation from the members section's dialog. */
async function invite(page: import("@playwright/test").Page, email: string): Promise<void> {
  await page.getByRole("button", { name: t("fr", "organizations.invite.submit") }).click();
  // Named: the settings are a dialog too, under it.
  const dialog = page.getByRole("dialog", { name: t("fr", "organizations.invite.title") });
  await dialog.getByLabel(t("fr", "organizations.invite.emailLabel")).fill(email);
  await dialog.getByRole("button", { name: t("fr", "organizations.invite.submit") }).click();
  await expect(dialog).toBeHidden();
}

test("the members section lists the owner and sends an invitation", async ({
  page,
  account,
  unique,
}) => {
  const invitee = `${unique("invitee")}@example.com`;
  await page.goto(paths.fr.members);
  await expect(
    page.getByRole("heading", { level: 1, name: t("fr", "organizations.members.title") }),
  ).toBeVisible();
  // The account menu and the hidden phone cards show the email too.
  await expect(page.getByRole("main").getByRole("table").getByText(account.email)).toBeVisible();
  await invite(page, invitee);
  await expect(page.getByText(invitee).first()).toBeVisible();
});

test("the organization's settings arrive with their form rendered, not with a skeleton", async ({
  page,
  account,
}) => {
  // Only a rendered form emits the `value` attribute. The bare value would pass
  // with a broken prefetch key, since the hydration payload still carries it.
  // Disabling JavaScript fails anyway: Next places streamed content with scripts.
  const organization = await page.request.get(paths.fr.organizationSettings);
  expect(organization.status()).toBe(200);
  expect(await organization.text()).toContain(`value="${account.organization?.name}"`);
});

test("the invitee signs in through the invitation link and joins the organization", async ({
  page,
  account,
  unique,
  trackAccount,
  newContext,
}) => {
  const invitee = `${unique("invitee")}@example.com`;
  trackAccount(invitee);
  await page.goto(paths.fr.members);
  await invite(page, invitee);
  await expect(page.getByText(invitee).first()).toBeVisible();

  const invitationId = await readInvitationId(invitee);
  const inviteePage = await (await newContext()).newPage();
  await inviteePage.goto(`/fr/invitations/${invitationId}`);
  await expect(inviteePage).toHaveURL(/\/fr\/connexion\?next=/);
  await signInWithOtp(inviteePage, "fr", invitee);

  // The invitation route sits outside the app's shell.
  await expect(inviteePage).toHaveURL(new RegExp(`/fr/invitations/${invitationId}$`));
  await expect(inviteePage.getByText(`Rejoindre ${account.organization?.name}`)).toBeVisible();
  await expect(inviteePage).toHaveTitle(
    `${t("fr", "organizations.invitationPage.pageTitle")} · ${IDENTITY.name}`,
  );
  await inviteePage
    .getByRole("button", { name: t("fr", "organizations.invitationPage.accept") })
    .click();
  // ONB-06: accepted first, the onboarding asks a name alone, then the organization joined opens.
  await expect(inviteePage).toHaveURL(new RegExp(`${paths.fr.onboarding}$`));
  await inviteePage.getByLabel(t("fr", "auth.onboarding.name")).fill("Maya Invitée");
  await inviteePage.getByRole("button", { name: t("fr", "auth.onboarding.maker.submit") }).click();
  await expect(inviteePage).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));
  // ONB-09: the welcome owed once the onboarding is finished, put off.
  await inviteePage
    .getByRole("button", { name: t("fr", "dashboard.welcome.later.action") })
    .click();
  await inviteePage.getByRole("button", { name: t("fr", "dashboard.welcome.later.leave") }).click();

  // The one they joined alone: a sign-up makes no organization (decision 0027).
  const organizations = await inviteePage.evaluate(async () => {
    const res = await fetch("/api/auth/organization/list");
    return (await res.json()) as { name: string }[];
  });
  expect(organizations.map((o) => o.name)).toHaveLength(1);
  expect(organizations.map((o) => o.name)).toContain(account.organization?.name);

  await page.goto(paths.fr.members);
  await expect(page.getByRole("table").getByText(invitee)).toBeVisible();
});

test("the owner can read the audit log in the settings' activity", async ({
  page,
  account,
  unique,
  baseURL,
}) => {
  // The API's tests prove the entries. This proves an owner can read them,
  // message keys included: a missing key renders its path.
  const invitee = `${unique("invitee")}@example.com`;
  const invited = await page.request.post("/api/auth/organization/invite-member", {
    data: { email: invitee, role: "editor" },
    headers: { origin: new URL(baseURL ?? "").origin },
  });
  expect(invited.status()).toBe(200);

  await page.goto(paths.fr.activity);
  await expect(page.getByRole("heading", { name: t("fr", "audit.title") })).toBeVisible();

  const log = page.getByRole("list").filter({ hasText: account.name });
  // Made by the onboarding, named as the test asked.
  await expect(log.getByText(/a créé l'organisation /)).toBeVisible();
  await expect(log.getByText(`a invité ${invitee} comme éditeur`)).toBeVisible();
  await expect(page.getByText(t("fr", "audit.empty.title"))).toHaveCount(0);

  // When next-intl cannot resolve a format it renders `String(date)`. Computing
  // that in the browser needs no timezone agreement with Node.
  const stamp = log.locator("time").first();
  const iso = await stamp.getAttribute("datetime");
  expect(iso).toBeTruthy();
  const rendered = ((await stamp.textContent()) ?? "").trim();
  const raw = await page.evaluate((value: string) => String(new Date(value)), iso as string);
  expect(rendered).not.toBe(raw);
  expect(rendered).not.toContain("GMT");
  // « 9 sept. 2026, 04:31 ». The time is required: two changes an hour apart
  // would read the same without it.
  expect(rendered).toMatch(/^\d{1,2}\s\p{L}+\.?\s\d{4},?\s\d{1,2}:\d{2}$/u);
});

test("an invitation that ran out says so to its invitee, and its inviter sends it again", async ({
  page,
  account,
  unique,
  trackAccount,
  newContext,
}) => {
  // 14/12/2026: an invitee opened a link two days old, which named nothing and left him outside.
  const invitee = `${unique("late")}@example.com`;
  trackAccount(invitee);
  await page.goto(paths.fr.members);
  await invite(page, invitee);
  const invitationId = await readInvitationId(invitee);
  await expireInvitation(invitationId);

  const inviteePage = await (await newContext()).newPage();
  await inviteePage.goto(`/fr/invitations/${invitationId}`);
  await signInWithOtp(inviteePage, "fr", invitee);
  await expect(
    inviteePage.getByRole("heading", {
      level: 1,
      name: t("fr", "organizations.invitationPage.expiredTitle"),
    }),
  ).toBeVisible();
  await expect(inviteePage.getByText(account.organization?.name ?? "")).toBeVisible();

  // The inviter still finds it, said to have run out, and sends it again from its row.
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: invitee });
  await expect(row).toContainText(
    t("fr", "organizations.invitations.lapsed").replace("{date}", ""),
  );
  await row
    .getByRole("button", { name: t("fr", "common.table.actionsFor").replace("{name}", invitee) })
    .click();
  await page.getByRole("menuitem", { name: t("fr", "organizations.invitations.resend") }).click();
  await expect(
    page.getByText(t("fr", "organizations.invitations.resent").replace("{email}", invitee)),
  ).toBeVisible();

  // The same link opens it now.
  await inviteePage.reload();
  await expect(inviteePage.getByText(`Rejoindre ${account.organization?.name}`)).toBeVisible();
});
