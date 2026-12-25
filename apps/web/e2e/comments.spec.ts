import { sql } from "./db";
import { expect, test } from "./fixtures";
import { expectAccessible, newBoard, t, writeScreen } from "./helpers";

/** A message with its placeholders filled, as a pattern: a label's words, whoever it names. */
const said = (path: string, values: Record<string, string>) =>
  new RegExp(
    Object.entries(values).reduce(
      (message, [name, value]) => message.replace(`{${name}}`, value),
      t("fr", path).replace(/[.*+?^$()|[\]\\]/g, "\\$&"),
    ),
  );

test("CMT-02 to CMT-08: a remark pinned on a screen is answered in its thread, handed to one's agent, then resolved and still readable", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(120_000);
  const organizationId = account.organization?.id ?? "";
  const { project, board } = await newBoard(page, organizationId);
  const place = { x: 0, y: 0, w: 390, h: 844 };
  const screenId = await writeScreen(
    page,
    organizationId,
    { projectId: project.id, boardId: board.id, pageId: board.page.id },
    place,
  );
  await canvas.open(board.id);
  // Where the screen's middle shows, from the camera the board keeps once it framed its page.
  const middle = () =>
    page.evaluate((place) => {
      const box = document
        .querySelector<HTMLElement>("[data-board-canvas]")
        ?.getBoundingClientRect();
      const kept = JSON.parse(localStorage.getItem("board-view") ?? "{}") as {
        state?: { cameras?: Record<string, { x: number; y: number; zoom: number }> };
      };
      const camera = Object.values(kept.state?.cameras ?? {})[0];
      if (!box || !camera) return null;
      return {
        x: box.left + (place.x + place.w / 2 + camera.x) * camera.zoom,
        y: box.top + (place.y + place.h / 3 + camera.y) * camera.zoom,
      };
    }, place);
  await expect.poll(middle, { timeout: 15_000 }).not.toBeNull();

  // CMT-02: the tool, then a click on the screen, then the remark.
  await page
    .getByRole("button", { name: t("fr", "boards.board.comments.add"), exact: true })
    .click();
  await expect(page.getByText(t("fr", "comments.board.adding"))).toBeVisible();
  const at = await middle();
  if (!at) throw new Error("no camera");
  await page.mouse.click(at.x, at.y);
  await page
    .getByRole("textbox", { name: t("fr", "comments.board.field") })
    .fill("Le bouton est trop bas");
  await page.getByRole("button", { name: t("fr", "comments.board.send"), exact: true }).click();
  const pin = page.getByRole("button", {
    name: said("comments.board.pin", { author: ".*", screen: "Accueil" }),
  });
  await expect(pin).toBeVisible({ timeout: 15_000 });

  // CMT-03: the thread opens under its pin, on what it says rather than on the button that ends it;
  // an answer follows in it.
  await expect(page.getByRole("dialog", { name: "Accueil" })).toBeFocused();
  const reply = page.getByRole("textbox", { name: t("fr", "comments.board.replyField") });
  await reply.fill("Je le remonte de 24 px");
  await page.getByRole("button", { name: t("fr", "comments.board.reply"), exact: true }).click();
  await expect(page.getByText("Je le remonte de 24 px")).toBeVisible();
  await expect(reply).toHaveValue("");

  // CMT-04: handed to the person's own agent, the one their synced folder linked.
  await page.getByRole("button", { name: t("fr", "comments.board.agent.hand") }).click();
  await expect(
    page.getByText(said("comments.board.agent.handed", { agent: "Claude Code · e2e" })),
  ).toBeVisible();

  // CMT-01: the list holds the open thread; the screen, with its thread and its list open, is audited.
  await page
    .getByRole("button", { name: new RegExp(`^${t("fr", "boards.board.comments.list")}`) })
    .click();
  const list = page.getByRole("region", { name: t("fr", "comments.board.list") });
  await expect(list.getByText("Le bouton est trop bas")).toBeVisible();
  await expectAccessible(page);

  // CMT-08: resolved, the pin leaves the board and the thread stays readable among the resolved.
  // The list's control closed the thread, as any press outside it does: its pin opens it again.
  await pin.click();
  await page.getByRole("button", { name: t("fr", "comments.board.resolve") }).click();
  await expect(pin).toBeHidden();
  await expect(list.getByText(t("fr", "comments.board.empty.open.title"))).toBeVisible();
  await list.getByRole("tab", { name: t("fr", "comments.board.tabs.resolved") }).click();
  await expect(list.getByText("Le bouton est trop bas")).toBeVisible();
  const [thread] = await sql()<{ resolved: boolean; handed: boolean; remarks: number }[]>`
    select t.resolved_at is not null as resolved, t.handed_to_agent_link_id is not null as handed,
      (select count(*)::int from comment c where c.thread_id = t.id) as remarks
    from comment_thread t where t.screen_id = ${screenId}
  `;
  expect(thread).toEqual({ resolved: true, handed: true, remarks: 2 });
});
