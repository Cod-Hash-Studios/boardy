import { localePrefix } from "@app/types";
import IDENTITY from "@app/types/identity" with { type: "json" };
import { localizedPath } from "../src/i18n/paths";
import { LEGAL_PAGES } from "../src/i18n/public-pages";
import { expect, test } from "./fixtures";
import { APP_URL, paths, t } from "./helpers";

test("the home page names its canonical address and the same page in every locale", async ({
  page,
}) => {
  await page.goto(paths.en.home);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    `${APP_URL}${localePrefix("en")}`,
  );
  const alternates = page.locator('link[rel="alternate"][hreflang]');
  const languages = await alternates.evaluateAll((links) =>
    Object.fromEntries(
      links.map((link) => [link.getAttribute("hreflang"), link.getAttribute("href")]),
    ),
  );
  expect(languages).toEqual({
    fr: `${APP_URL}${localePrefix("fr")}`,
    en: `${APP_URL}${localePrefix("en")}`,
    "x-default": APP_URL,
  });
  await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute("content", "en_US");
});

test("the page that is not there says so in its title", async ({ page }) => {
  await page.goto("/fr/cette-page-n-existe-pas");
  await expect(page).toHaveTitle(`${t("fr", "common.notFoundTitle")} · ${IDENTITY.name}`);
});

test("a public page carries the public messages only, and a signed-in page all of them", async ({
  page,
  account: _account,
}) => {
  const accountOnly = t("fr", "account.memberSince").split(" {")[0] ?? "";
  const legal = await (
    await page.request.get(localizedPath("fr", LEGAL_PAGES.legal.pathname))
  ).text();
  expect(legal).not.toContain(accountOnly);
  const account = await (await page.request.get(paths.fr.profile)).text();
  expect(account).toContain(accountOnly);
});

test("the sitemap, robots.txt and llms.txt list the public pages", async ({ request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain(`<loc>${APP_URL}${localePrefix("fr")}</loc>`);
  expect(sitemap).toContain(`<loc>${APP_URL}${localePrefix("en")}</loc>`);
  expect(sitemap).toContain(`hreflang="x-default" href="${APP_URL}"`);

  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain(`Sitemap: ${APP_URL}/sitemap.xml`);
  expect(robots).toContain(`Disallow: ${localePrefix("fr")}/dashboard`);
  expect(robots).toContain(`Disallow: ${localePrefix("en")}/dashboard`);
  expect(robots).not.toMatch(/^Disallow: \/(fr|en)$/m);

  const llms = await request.get("/llms.txt");
  expect(llms.headers()["content-type"]).toContain("text/plain");
  const text = await llms.text();
  expect(text).toContain(`(${APP_URL}${localePrefix("fr")}): `);
  expect(text).toContain(`(${APP_URL}${localePrefix("en")}): `);
});

/** A crawler keeps no cookie: each French localized public pathname answers it at once, never a redirect. */
test("a localized public page answers a client with no cookie, with no redirect", async ({
  playwright,
  baseURL,
}) => {
  for (const pathname of ["/login", "/legal", "/privacy", "/terms"] as const) {
    // A context per path: one shared would send the locale cookie the first answer set.
    const crawler = await playwright.request.newContext({ baseURL });
    const answer = await crawler.get(localizedPath("fr", pathname), { maxRedirects: 0 });
    expect(answer.status(), pathname).toBe(200);
    await crawler.dispose();
  }
});
