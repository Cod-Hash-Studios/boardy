import type { Page, Request } from "@playwright/test";
import { DEMO_PEOPLE } from "../src/modules/auth/demo-people";
import { expect, test } from "./fixtures";
import { paths, TEST_OTP, t } from "./helpers";

/**
 * The dev sign-in: the suite's API runs on
 * the loopback with its test code, so the page answers here, linked from
 * the sign-in page, and one click on a demo person signs in.
 *
 * The demo owner's address is fixed, and the suite spends per-address
 * budgets that nothing resets (five codes in a quarter of an hour): ten
 * repeats of a click on it would be refused from the sixth. So the spec
 * checks that the click sends the owner's address and the test code, then
 * hands the two requests on with an address of its own, which is deleted.
 */

const { owner } = DEMO_PEOPLE;
const FLOW = /\/api\/auth\/(?:email-otp\/send-verification-otp|sign-in\/email-otp)$/;

/** Sends the flow's requests under `email`, keeping what the page asked for in `asked`. */
async function asSomeoneElse(page: Page, email: string, asked: Record<string, unknown>[]) {
  await page.route(FLOW, async (route, request: Request) => {
    const body = request.postDataJSON() as Record<string, unknown>;
    asked.push(body);
    await route.continue({ postData: JSON.stringify({ ...body, email }) });
  });
}

test("the sign-in page links to the dev sign-in on a local stack", async ({ page }) => {
  await page.goto(paths.fr.login);
  await page.getByRole("link", { name: t("fr", "auth.devLogin.link") }).click();
  await expect(page).toHaveURL(new RegExp(`${paths.fr.devLogin}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: t("fr", "auth.devLogin.title") }),
  ).toBeVisible();
});

test("one click on the owner signs in through the email-code flow and lands", async ({
  page,
  unique,
  trackAccount,
}) => {
  const email = `${unique("dev-login")}@example.com`;
  trackAccount(email);
  const asked: Record<string, unknown>[] = [];
  await asSomeoneElse(page, email, asked);

  await page.goto(paths.fr.devLogin);
  await page
    .getByRole("button", { name: t("fr", "auth.devLogin.signInAs").replace("{name}", owner.name) })
    .click();

  // A new account lands on the onboarding, as any first sign-in does (ONB-05).
  await expect(page).toHaveURL(new RegExp(`${paths.fr.onboarding}$`));
  expect(asked).toEqual([
    { email: owner.email, type: "sign-in" },
    { email: owner.email, otp: TEST_OTP },
  ]);
});
