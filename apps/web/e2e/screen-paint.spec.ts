import { sql } from "./db";
import { expect, test } from "./fixtures";
import { put, seedScreens } from "./seed-screens";

/** The screens in a process of their own, as in a person's browser: one held there holds not the board. */
test.use({ launchOptions: { args: ["--site-per-process"] } });

/** A page of one colour, loaded at once on a board and held before its first paint. */
const slowToPaint = (colour: string) => `<!doctype html><html>
  <body style="margin:0;height:100vh;background:${colour}"><script>
    const hold = (from) => { while (performance.now() - from < 2500); };
    if (parent !== window) addEventListener("load", () => requestAnimationFrame(hold));
  </script></body></html>`;

const VIOLET = "91,61,245";
const GREEN = "47,158,68";

/** The colours in turn, a page's own by its name: its image fading over it rounds it by a level. */
function inTurn(colours: readonly string[]): string[] {
  const near = (one: string, other: string) => {
    const levels = other.split(",").map(Number);
    return one.split(",").every((level, at) => Math.abs(Number(level) - (levels[at] ?? 0)) <= 2);
  };
  return colours
    .map((colour) => [VIOLET, GREEN].find((own) => near(colour, own)) ?? colour)
    .filter((colour, at, all) => colour !== all[at - 1]);
}

test("BRD-07: a page slow to paint leaves what stood in its place until it has, never a blank", async ({
  page,
  account,
  canvas,
}) => {
  test.setTimeout(90_000);
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const write = (colour: string) =>
    put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/accueil.html`, {
      html: slowToPaint(colour),
      title: "Accueil",
    });
  await write("#5b3df5");
  const isDrawn = async () => {
    const [row] = await sql()<{ drawn: boolean }[]>`
      select image_revision = content_revision as drawn from screen where id = ${seeded.home}
    `;
    return row?.drawn;
  };
  await expect.poll(isDrawn, { timeout: 30_000 }).toBe(true);

  // Filmed from an empty page: the home shows this very screen on its board's card.
  await page.goto("about:blank");
  // What the display shows, frame by frame: a screenshot would wait for the page held.
  const shots: string[] = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
    shots.push(data);
    // The last one may find the page closed, the journey over.
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
  });
  await cdp.send("Page.startScreencast", { format: "png" });
  await canvas.open(seeded.boardId);
  const shown = page.locator('[data-board-layer="live"] iframe[title="Accueil"][data-painted]');
  await expect(shown).toHaveCSS("background-color", "rgb(255, 255, 255)", { timeout: 20_000 });
  const inside = page.frameLocator('[data-board-layer="live"] iframe[title="Accueil"]');
  const box = await shown.boundingBox();
  if (!box) throw new Error("no frame box");
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const seen = async () => {
    const colours = await page.evaluate(
      async ([shots, { x, y }]) => {
        const colours: string[] = [];
        for (const shot of shots) {
          const png = Uint8Array.from(atob(shot), (one) => one.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
          const pen = new OffscreenCanvas(1, 1).getContext("2d");
          pen?.drawImage(bitmap, -Math.round(x), -Math.round(y));
          const colour = pen?.getImageData(0, 0, 1, 1).data.slice(0, 3).join();
          if (colour) colours.push(colour);
        }
        return colours;
      },
      [shots, middle] as const,
    );
    return inTurn(colours);
  };
  await inside.locator("body").evaluate(() => 0);
  const opening = await seen();
  expect(opening.slice(opening.indexOf(VIOLET))).toEqual([VIOLET]);

  // Written again under the pointer: the page before it stays over it until it has painted.
  await page.mouse.move(middle.x, middle.y);
  shots.length = 0;
  await write("#2f9e44");
  await expect(inside.locator("body")).toHaveCSS("background-color", "rgb(47, 158, 68)");
  await expect(page.locator('[data-board-layer="live"] [data-screen] iframe')).toHaveCount(2);
  await expect.poll(async () => (await seen()).at(-1)).toBe(GREEN);
  expect(await seen()).toEqual([VIOLET, GREEN]);
});
