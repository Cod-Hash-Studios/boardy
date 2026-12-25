import IDENTITY from "@app/types/identity" with { type: "json" };
import { localizedPath } from "../src/i18n/paths";
import { expect, test } from "./fixtures";
import { expectScreenInBothThemes, t } from "./helpers";

const PATH = localizedPath("fr", "/download");

test("the download page passes an accessibility audit in both themes, on a computer and a phone", async ({
  page,
}) => {
  await page.goto(PATH);
  await expect(page).toHaveTitle(
    t("fr", "marketing.download.meta.title").replace("{app}", IDENTITY.name),
  );
  await expectScreenInBothThemes(page);
});

for (const [system, agent, first] of [
  ["a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "mac"],
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "windows"],
] as const)
  test(`a person on ${system} is offered their own package first`, async ({ newContext }) => {
    const page = await (await newContext({ userAgent: agent })).newPage();
    await page.goto(PATH);
    await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText(
      t("fr", `marketing.download.${first}.title`),
    );
    // No app for Windows yet: its card leads to the board in the browser, and to no file.
    await expect(
      page.getByRole("link", { name: t("fr", "marketing.download.browser") }),
    ).toHaveAttribute("href", localizedPath("fr", "/dashboard"));
    await expect(page.locator('a[href$=".dmg"]')).toHaveCount(2);
    await expect(page.locator('a[href$=".exe"]')).toHaveCount(0);
  });

test("an installed app is led from the product's own address to the release that holds each file", async ({
  request,
}) => {
  const ledTo = async (file: string) => {
    const answer = await request.get(`/desktop-app/${file}`, { maxRedirects: 0 });
    return [answer.status(), answer.headers().location];
  };
  const releases = "https://github.com/Cod-Hash-Studios/boardy-app/releases";
  expect(await ledTo("latest-mac.yml?noCache=1")).toEqual([
    307,
    `${releases}/latest/download/latest-mac.yml?noCache=1`,
  ]);
  expect(await ledTo("Boardy-1.2.3-mac-arm64.zip.blockmap")).toEqual([
    307,
    `${releases}/download/v1.2.3/Boardy-1.2.3-mac-arm64.zip.blockmap`,
  ]);
  expect((await ledTo("another-file.sh"))[0]).toBe(404);
});
