import { DEFAULT_LOCALE } from "@app/types";
import type { Page } from "@playwright/test";
import { readAuditActions, readDeleteAccountToken, readInvitationId, userExists } from "./db";
import { expect, test } from "./fixtures";
import {
  expectAccessible,
  finishOnboarding,
  paths,
  reachCodeStep,
  signInWithOtp,
  TEST_OTP,
  t,
} from "./helpers";

test("anonymous visitors are sent to login with the requested path", async ({ page }) => {
  const response = await page.goto(paths.fr.account);
  expect(response?.ok()).toBe(true);
  await expect(page).toHaveURL(/\/fr\/connexion\?next=%2Ffr%2Fcompte$/);
});

test("unauthenticated /api/v1/me through the web origin is a JSON 401 with no-store", async ({
  page,
}) => {
  const res = await page.request.get("/api/v1/me");
  expect(res.status()).toBe(401);
  expect(res.headers()["cache-control"]).toBe("private, no-store");
  expect(await res.json()).toMatchObject({ status: 401, code: "UNAUTHORIZED" });
});

test("first sign-in leads through the onboarding to an organization of one's own, on the dashboard", async ({
  page,
  unique,
  trackAccount,
}) => {
  const email = `${unique("first")}@example.com`;
  trackAccount(email);

  await page.goto(paths.fr.login);
  await signInWithOtp(page, "fr", email);
  // ONB-01: a name and a first organization, written by "Continuer".
  await finishOnboarding(page, "Nathaniel", "Atelier Nord");
  await expect(
    page.getByRole("heading", { level: 1, name: t("fr", "dashboard.title") }),
  ).toBeVisible();
  await expect(page.getByText("Atelier Nord", { exact: false }).first()).toBeVisible();
  // The organization at the top of the sidebar, as the home's artboard draws it, one alone included.
  await expect(
    page.getByRole("button", {
      name: new RegExp(`^Atelier Nord.*${t("fr", "organizations.switcher.label")}`),
    }),
  ).toBeVisible();
  // Audited here: every account lands on this screen first.
  await expectAccessible(page);
  expect(await userExists(email)).toBe(true);

  // AUTH-15: signed in, the sign-in page is not a place to stay on.
  await page.goto(paths.fr.login);
  await expect(page).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));
  // The account's old address opens the profile in the settings: where `next` led is where it ends.
  await page.goto(`${paths.fr.login}?next=${encodeURIComponent(paths.fr.account)}`);
  await expect(page).toHaveURL(new RegExp(`${paths.fr.profile}$`));
});

test("a first sign-in through a dead invitation link lands on the dashboard once onboarded, and stays", async ({
  page,
  unique,
  trackAccount,
}) => {
  // 14/12/2026: an invitee whose invitation had expired signed in through its link, went to the
  // dashboard from its card, was sent to the onboarding, and once it was done the page went back and
  // forth between the two until a reload.
  const email = `${unique("dead-link")}@example.com`;
  trackAccount(email);
  await page.goto("/fr/invitations/00000000-0000-4000-8000-000000000000");
  await expect(page).toHaveURL(new RegExp(`${paths.fr.login}\\?`));
  await signInWithOtp(page, "fr", email);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: t("fr", "organizations.invitationPage.invalidTitle"),
    }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: t("fr", "organizations.invitationPage.backToDashboard") })
    .click();
  const onboardings: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith(paths.fr.onboarding))
      onboardings.push(request.url());
  });
  await finishOnboarding(page, "Jérôme", "Atelier Sud");
  await expect(
    page.getByRole("heading", { level: 1, name: t("fr", "dashboard.title") }),
  ).toBeVisible();
  const settled = onboardings.length;
  // The organization's name comes with a read of the page's own: a loop asks for the onboarding
  // again in the meantime.
  await expect(page.getByText("Atelier Sud", { exact: false }).first()).toBeVisible();
  expect(onboardings.length).toBe(settled);
  await expect(page).toHaveURL(new RegExp(`${paths.fr.dashboard}$`));
});

function watchSignIns(page: Page): string[] {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/sign-in/email-otp")) sent.push(request.url());
  });
  return sent;
}

test("a pasted code signs in with nothing pressed", async ({ page, unique, trackAccount }) => {
  const email = `${unique("pasted")}@example.com`;
  trackAccount(email);
  const signIns = watchSignIns(page);

  await page.goto(paths.fr.login);
  const code = await reachCodeStep(page, "fr", email);
  await code.focus();
  // A paste from an email that spaces its digits: the space is dropped, not the last digit.
  await page.keyboard.insertText(`${TEST_OTP.slice(0, 3)} ${TEST_OTP.slice(3)}`);

  await expect(page).toHaveURL(new RegExp(`${paths.fr.onboarding}$`));
  expect(signIns).toHaveLength(1);
});

test("the send checks the address on click, the code fills six slots, and resending says its wait", async ({
  page,
  unique,
  trackAccount,
}) => {
  const email = `${unique("slots")}@example.com`;
  trackAccount(email);
  await page.goto(paths.fr.login);
  const send = page.getByRole("button", { name: t("fr", "auth.sendCode") });
  await expect(send).not.toHaveAttribute("aria-disabled");
  await page.getByLabel(t("fr", "auth.emailLabel")).fill("person@");
  await send.click();
  await expect(page.getByLabel(t("fr", "auth.emailLabel"))).toHaveAttribute("aria-invalid", "true");

  const code = await reachCodeStep(page, "fr", email);
  const slots = page.locator("[data-slot=code-slots] > span");
  await expect(slots).toHaveCount(TEST_OTP.length);
  await expect(
    page.getByRole("button", { name: new RegExp(t("fr", "auth.resendIn").split("{")[0] ?? "") }),
  ).toHaveAttribute("aria-disabled", "true");
  await code.pressSequentially(TEST_OTP.slice(0, 2));
  await expect(slots.nth(0)).toHaveText(TEST_OTP.charAt(0));
  await expect(slots.nth(2)).toHaveAttribute("data-active", "true");
  await expectAccessible(page);
  await code.pressSequentially(TEST_OTP.slice(2));
  await expect(page).toHaveURL(new RegExp(`${paths.fr.onboarding}$`));
});

test("the code's last typed digit signs in with nothing pressed", async ({
  page,
  unique,
  trackAccount,
}) => {
  const email = `${unique("typed")}@example.com`;
  trackAccount(email);
  const signIns = watchSignIns(page);

  await page.goto(paths.fr.login);
  const code = await reachCodeStep(page, "fr", email);
  await code.pressSequentially(TEST_OTP.slice(0, -1));
  await expect(code).toHaveValue(TEST_OTP.slice(0, -1));
  expect(signIns).toHaveLength(0);
  await code.pressSequentially(TEST_OTP.slice(-1));

  await expect(page).toHaveURL(new RegExp(`${paths.fr.onboarding}$`));
  expect(signIns).toHaveLength(1);
});

test("the session survives a reload and the profile carries role and organization", async ({
  page,
  signUp,
}) => {
  const admin = await signUp({ name: "Owner Tester", admin: true });
  await page.goto(paths.fr.dashboard);
  await page.reload();
  // Scoped to the account menu's button, for the same reason as above.
  await expect(
    page.getByRole("button", {
      name: new RegExp(`^Owner Tester .*, ${t("fr", "common.nav.account")}$`),
    }),
  ).toBeVisible();
  const me = await page.request.get("/api/v1/me");
  expect(me.status()).toBe(200);
  const { data } = await me.json();
  expect(data).toMatchObject({ email: admin.email, role: "admin", locale: DEFAULT_LOCALE });
  expect(data.activeOrganizationId).toBe(admin.organization?.id);
});

test("the session cookie is production's: secure, prefixed __Secure-, out of a script's reach", async ({
  page,
  account: _account,
}) => {
  // Chromium keeps secure cookies on http://localhost, a secure context.
  await page.goto(paths.fr.dashboard);
  const session = (await page.context().cookies()).find((cookie) =>
    cookie.name.endsWith(".session_token"),
  );
  expect(session).toMatchObject({
    name: expect.stringMatching(/^__Secure-[a-z0-9-]+\.session_token$/),
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
  });
});

test("one page load is one request id, from the browser to the API and back", async ({
  page,
  account: _account,
}) => {
  // `src/proxy.ts` mints the id, `lib/api/server.ts` forwards it and the API
  // keeps it. Nothing else detects a break in this chain.
  const page1 = await page.goto(paths.fr.dashboard);
  const pageId = page1?.headers()["x-request-id"];
  expect(pageId).toMatch(/^[0-9a-f-]{36}$/);
  // Read from the served HTML: live, the meta may already hold the id of the
  // re-render `TimeZoneSync` triggers after hydration.
  const html = (await page1?.text()) ?? "";
  expect(html).toContain(`<meta name="request-id" content="${pageId}"`);

  // A caller's id is kept, so an edge or a load test can own the trace.
  const mine = "e2e-correlation-1";
  const supplied = await page.request.get(paths.fr.dashboard, {
    headers: { "x-request-id": mine },
  });
  expect(supplied.headers()["x-request-id"]).toBe(mine);

  const api = await page.request.get("/api/v1/me", { headers: { "x-request-id": mine } });
  expect(api.status()).toBe(200);
  expect(api.headers()["x-request-id"]).toBe(mine);
});

test("sign-out ends the session", async ({ page, account: _account }) => {
  await page.goto(paths.fr.dashboard);
  await page.getByRole("button", { name: t("fr", "common.nav.account") }).click();
  await page.getByRole("menuitem", { name: t("fr", "common.signOut") }).click();
  await expect(page).toHaveURL(/\/fr$/);
  expect((await page.request.get("/api/v1/me")).status()).toBe(401);
});

test("account deletion requires the emailed confirmation link", async ({
  page,
  signUp,
  newContext,
  baseURL,
}) => {
  // A member of another's organization, so the erasure has an audit entry to reach.
  const ownerContext = await newContext();
  const owner = await signUp({ name: "Owner" }, ownerContext);
  const member = await signUp({ name: "Member", organization: null });
  const origin = { origin: new URL(baseURL ?? "").origin };
  await ownerContext.request.post("/api/auth/organization/invite-member", {
    data: { email: member.email, role: "editor" },
    headers: origin,
  });
  const invitationId = await readInvitationId(member.email);
  const accepted = await page.request.post("/api/auth/organization/accept-invitation", {
    data: { invitationId },
    headers: origin,
  });
  expect(accepted.status()).toBe(200);

  await page.goto(paths.fr.profile);
  await page.getByRole("button", { name: t("fr", "account.deleteAccount") }).click();
  await page.getByRole("button", { name: t("fr", "account.deleteConfirm") }).click();
  await expect(page.getByText(t("fr", "account.deleteEmailSent"))).toBeVisible();
  expect(await userExists(member.email)).toBe(true);

  const token = await readDeleteAccountToken(member.userId);
  const callbackURL = encodeURIComponent(`${paths.fr.login}?flash=deleted`);
  // The flash is then removed from the address so a reload does not show it again.
  const landed = await page.goto(
    `/api/auth/delete-user/callback?token=${token}&callbackURL=${callbackURL}`,
  );
  expect(landed?.url()).toMatch(/\/fr\/connexion\?flash=deleted$/);
  await expect(page.getByText(t("fr", "common.flash.accountDeleted"))).toBeVisible();
  await expect(page).toHaveURL(/\/fr\/connexion$/);
  expect(await userExists(member.email)).toBe(false);

  // The entry survives as the organization's history, but its actor label is
  // personal data and is cleared.
  const joined = (await readAuditActions(owner.organization?.id ?? "")).filter(
    (entry) => entry.action === "member.joined",
  );
  expect(joined).toHaveLength(1);
  expect(joined[0]?.actorLabel).toBeNull();
});

test("pages ship a nonce Content Security Policy and refuse to be framed", async ({ page }) => {
  // `fixtures.ts` fails any test on a reported violation. This asserts the headers.
  const landing = await page.goto(paths.fr.home);
  expect(landing?.headers()["content-security-policy"]).toMatch(
    /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/,
  );
  expect(landing?.headers()["x-frame-options"]).toBe("DENY");
  expect(landing?.headers()["cross-origin-opener-policy"]).toBe("same-origin");
  expect(landing?.headers()["cross-origin-resource-policy"]).toBe("same-origin");
});

test("no cache keeps a page, nothing on the way may rewrite it, and it leaves compressed", async ({
  page,
}) => {
  // A proxy that rewrites a page breaks its hydration: React then draws it a second time.
  for (const path of [paths.fr.home, paths.fr.login]) {
    const headers = (await page.goto(path))?.headers() ?? {};
    expect([headers["cache-control"], headers["content-encoding"]]).toEqual([
      "private, no-cache, no-store, max-age=0, must-revalidate, No-Transform",
      "gzip",
    ]);
  }
});
