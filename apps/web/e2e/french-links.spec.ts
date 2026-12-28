import { expect, test } from "./fixtures";

/** The links people hold from the French interface, asked of the server as built. The whole table is the unit suite's. */
test("a link of the French interface leads to its English page for good, its query kept", async ({
  playwright,
  baseURL,
}) => {
  const client = await playwright.request.newContext({ baseURL });
  for (const [held, english] of [
    ["/fr", "/"],
    ["/fr/", "/fr"],
    ["/fr/tableaux/b1?page=p1&page=p2", "/boards/b1?page=p1&page=p2"],
    ["/fr/boards/b1", "/boards/b1"],
    ["/fr/partage/tok/jouer?screen=s1&as=phone", "/shared/tok/play?screen=s1&as=phone"],
    ["/fr/p/tok?screen=s1", "/p/tok?screen=s1"],
    ["/fr/invitations/i1", "/invitations/i1"],
    ["/fr/oauth/authorize?client_id=c&state=a%2Bb", "/oauth/authorize?client_id=c&state=a%2Bb"],
    ["/avis/tok", "/opinion/tok"],
  ] as const) {
    const answer = await client.get(held, { maxRedirects: 0 });
    expect({ held, status: answer.status(), to: answer.headers().location }).toEqual({
      held,
      status: 308,
      to: english,
    });
  }
  await client.dispose();
});

test("an invitation's French link opens the invitation, through the sign-in", async ({ page }) => {
  const id = "00000000-0000-4000-8000-000000000000";
  await page.goto(`/fr/invitations/${id}`);
  await expect(page).toHaveURL(new RegExp(`/login\\?next=%2Finvitations%2F${id}$`));
});
