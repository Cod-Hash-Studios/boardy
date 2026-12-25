import { DEFAULT_LOCALE } from "@app/types";
import { localizedPath } from "../src/i18n/paths";
import { LEGAL_PAGES } from "../src/i18n/public-pages";
import { DEFAULT_PRESET, PRESET_COOKIE, PRESETS } from "../src/lib/theme-preset";
import { readInvitationId } from "./db";
import { expect, test } from "./fixtures";
import {
  applyTheme,
  expectAccessible,
  expectFitsPhone,
  expectScreenInBothThemes,
  paths,
  t,
} from "./helpers";

// Only the template's screens. A module's screens are audited in its own spec,
// so deleting a module never edits this file.

// Planted pages that prove the phone check refuses each kind of overflow.

test("the phone check names an element wider than the phone", async ({ page }) => {
  await page.setContent(`<div style="width: 600px">Trop large</div>`);
  await expect(expectFitsPhone(page)).rejects.toThrow(/<div> “Trop large” ends at 608px/);
});

test("the phone check names a fixed element the screen cuts", async ({ page }) => {
  await page.setContent(`<div style="position: fixed; top: 0; left: 0; width: 600px">Fixe</div>`);
  await expect(expectFitsPhone(page)).rejects.toThrow(/<div> “Fixe” ends at 600px/);
});

test("the phone check names a fixed element a clipping parent does not contain", async ({
  page,
}) => {
  await page.setContent(
    `<div style="overflow: hidden; width: 100px"><div style="position: fixed; left: 0; width: 600px">Toast coupé</div></div>`,
  );
  await expect(expectFitsPhone(page)).rejects.toThrow(/<div> “Toast coupé” ends at 600px/);
});

test("the phone check refuses a root that hides its overflow", async ({ page }) => {
  await page.setContent(`<html style="overflow-x: clip"><body><p>Coupé</p></body></html>`);
  await expect(expectFitsPhone(page)).rejects.toThrow(/<html> hides its overflow \(clip\)/);
});

test("the phone check lets an open dialog lock the page's scroll, and no other hidden body", async ({
  page,
}) => {
  // Base UI's lock: `overflow: hidden` in the body's `style` while a modal popup is open.
  const open = `<div role="dialog" aria-modal="true">Ouvert</div>`;
  await page.setContent(`<body style="overflow: hidden">${open}</body>`);
  await expectFitsPhone(page);
  await page.setContent(
    `<body style="overflow: hidden">${open}<div style="width: 600px">Sous le verrou</div></body>`,
  );
  await expect(expectFitsPhone(page)).rejects.toThrow(/<div> “Sous le verrou” ends at 608px/);
  await page.setContent(`<body style="overflow: hidden"><p>Masqué</p></body>`);
  await expect(expectFitsPhone(page)).rejects.toThrow(/<body> hides its overflow \(hidden\)/);
});

for (const path of [
  paths.fr.login,
  paths.fr.devLogin,
  "/fr/cette-page-n-existe-pas",
  ...Object.values(LEGAL_PAGES).map((legal) => localizedPath("fr", legal.pathname)),
]) {
  test(`the public page ${path} passes an accessibility audit in both themes`, async ({ page }) => {
    await page.goto(path);
    await expectScreenInBothThemes(page);
  });
}

// A platform admin, so the admin area is part of the tour.
for (const path of [
  paths.fr.dashboard,
  paths.fr.notifications,
  paths.fr.admin,
  paths.fr.adminStats,
  localizedPath("fr", "/admin/notifications"),
  localizedPath("fr", "/admin/notifications/new"),
]) {
  test(`the signed-in page ${path} passes an accessibility audit in both themes`, async ({
    page,
    signUp,
  }) => {
    await signUp({ admin: true });
    await page.goto(path);
    await expectScreenInBothThemes(page, {
      reach: () => expect(page.getByRole("heading", { level: 1 })).toBeVisible(),
    });
  });
}

test("a broadcast's page passes an accessibility audit in both themes", async ({
  newContext,
  signUp,
}) => {
  // A context of its own: axe gathers a frame's results on
  // a second page of the context.
  const context = await newContext();
  await signUp({ admin: true }, context);
  const page = await context.newPage();
  // Never a person: a draft naming one blocks their account's deletion at teardown.
  const created = await page.request.post("/api/v1/admin/broadcasts", {
    data: {
      copy: {
        [DEFAULT_LOCALE]: { title: "Annonce auditée", body: "Son aperçu, son test, son envoi." },
      },
      link: null,
      channels: ["in_app", "email"],
      target: { kind: "everyone" },
    },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()).data as { id: string };
  await page.goto(localizedPath("fr", "/admin/notifications/[id]", { id }));
  await expectScreenInBothThemes(page, {
    reach: async () => {
      await expect(page.getByRole("heading", { level: 1, name: "Annonce auditée" })).toBeVisible();
      await expect(page.locator("iframe[sandbox]")).toHaveCount(1);
    },
    // Axe cannot enter a sandboxed frame that runs no script, and would wait
    // on it until the timeout.
    exclude: ["iframe[sandbox]"],
  });
});

// States reached only after an action, which an audit at rest never sees.

test("the sign-in code step passes an accessibility audit in both themes", async ({
  page,
  unique,
}) => {
  const email = `${unique("code")}@example.com`;
  await page.goto(paths.fr.login);
  await expectScreenInBothThemes(page, {
    reach: async () => {
      await page.getByLabel(t("fr", "auth.emailLabel")).fill(email);
      await page.getByRole("button", { name: t("fr", "auth.sendCode") }).click();
      await expect(page.getByLabel(t("fr", "auth.codeLabel"))).toBeVisible();
    },
  });
});

test("a form showing its errors passes an accessibility audit in both themes", async ({ page }) => {
  await page.goto(paths.fr.login);
  await expectScreenInBothThemes(page, {
    reach: async () => {
      // The form's own check, tied to the field, not the browser's bubble.
      await page.getByLabel(t("fr", "auth.emailLabel")).fill("not an address");
      await page.getByRole("button", { name: t("fr", "auth.sendCode") }).click();
      await expect(page.getByLabel(t("fr", "auth.emailLabel"))).toHaveAttribute(
        "aria-invalid",
        "true",
      );
    },
  });
});

test("an open confirmation dialog passes an accessibility audit in both themes", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.fr.profile);
  await expectScreenInBothThemes(page, {
    reach: async () => {
      await page.getByRole("button", { name: t("fr", "account.deleteAccount") }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
    },
  });
});

test("an open menu passes an accessibility audit in both themes", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.fr.dashboard);
  await expectScreenInBothThemes(page, {
    reach: async () => {
      await page
        .getByRole("button", { name: new RegExp(`, ${t("fr", "common.nav.account")}$`) })
        .click();
      await expect(page.getByRole("menu")).toBeVisible();
    },
  });
});

test("an open select passes an accessibility audit in both themes", async ({
  page,
  account: _account,
}) => {
  await page.goto(paths.fr.members);
  // No phone check: a list placed for the computer's viewport is cut once the
  // viewport shrinks under it; the page's own audit checks the phone.
  for (const theme of ["light", "dark"] as const) {
    await applyTheme(page, theme);
    await page.getByRole("button", { name: t("fr", "organizations.invite.submit") }).click();
    await page.getByRole("combobox", { name: t("fr", "organizations.invite.roleLabel") }).click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await expectAccessible(page);
  }
});

test("the invitation page passes an accessibility audit in both themes", async ({
  page,
  account,
  signUp,
  newContext,
  baseURL,
}) => {
  const inviteeContext = await newContext();
  const invitee = await signUp({ organization: null }, inviteeContext);
  const invited = await page.request.post("/api/auth/organization/invite-member", {
    data: { email: invitee.email, role: "editor", organizationId: account.organization?.id },
    headers: { origin: new URL(baseURL ?? "").origin },
  });
  expect(invited.status()).toBe(200);

  const inviteePage = await inviteeContext.newPage();
  await inviteePage.goto(`/fr/invitations/${await readInvitationId(invitee.email)}`);
  await expectScreenInBothThemes(inviteePage, {
    reach: () => expect(inviteePage.getByRole("heading", { level: 1 })).toBeVisible(),
  });
});

// Every other preset in both schemes: its own
// colours, so its own audit, on the sign-in page and the dashboard. The
// cookie the account page writes, set before the page is served.
for (const preset of PRESETS.filter((preset) => preset !== DEFAULT_PRESET)) {
  test(`the sign-in page passes an accessibility audit in the ${preset} preset, in both themes`, async ({
    page,
    baseURL,
  }) => {
    await page.context().addCookies([{ name: PRESET_COOKIE, value: preset, url: baseURL ?? "" }]);
    await page.goto(paths.fr.login);
    await expect(page.locator("html")).toHaveAttribute("data-preset", preset);
    await expectScreenInBothThemes(page);
  });

  test(`the dashboard passes an accessibility audit in the ${preset} preset, in both themes`, async ({
    page,
    baseURL,
    account: _account,
  }) => {
    await page.context().addCookies([{ name: PRESET_COOKIE, value: preset, url: baseURL ?? "" }]);
    await page.goto(paths.fr.dashboard);
    await expect(page.locator("html")).toHaveAttribute("data-preset", preset);
    await expectScreenInBothThemes(page, {
      reach: () => expect(page.getByRole("heading", { level: 1 })).toBeVisible(),
    });
  });
}
