import { LOCAL_AGENTS_BRIDGE, type LocalRunInput } from "@app/types/modules/agents/local";
import type { Page } from "@playwright/test";
import { sql } from "./db";
import { expect, test } from "./fixtures";
import {
  beginStart,
  expectAccessible,
  expectFitsPhone,
  finishOnboarding,
  paths,
  signInWithOtp,
  t,
} from "./helpers";

/**
 * A new person's first minutes (`docs/features/start/start.md`): what they make, what they like,
 * the app, who draws. The desktop app is played by its bridge alone, as its contract says it
 * (`packages/types`, `agents/local.ts`).
 */

const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const IN_THE_APP = `${MAC} Electron/43.0.0`;
const WORDS = "A page for a wooden armchair, sold at €890";
const BOARD = /\/boards\/([0-9a-f-]{36})/;

const heading = (page: Page, key: string) =>
  page.getByRole("heading", { level: 1, name: t("en", key) });
const button = (page: Page, key: string) =>
  page.getByRole("button", { name: t("en", key), exact: true });
const sentence = (page: Page) =>
  page.getByRole("textbox", { name: t("en", "start.references.words") });

/** The wall's first picture, attached by a press. */
async function chooseFirst(page: Page): Promise<void> {
  const wall = page.getByRole("region", { name: t("en", "start.references.wall") });
  const kept = page.waitForResponse(
    (answer) => answer.url().endsWith("/api/v1/start") && answer.request().method() === "PATCH",
  );
  await wall.getByRole("button").first().click();
  expect((await kept).ok()).toBe(true);
  await expect(wall.getByRole("button", { pressed: true })).toHaveCount(1);
  await expect(attached(page).getByRole("img")).toHaveCount(1);
  // What is attached never writes in the sentence.
  await expect(sentence(page)).toHaveValue(WORDS);
}

const attached = (page: Page) =>
  page.getByRole("list", { name: t("en", "common.references.attached") });

/** The titles of the sections of a board's pages, and how many pictures it holds. */
async function boardHolds(boardId: string) {
  const nodes = await sql()<{ kind: string; title: string | null }[]>`
    select coalesce(n.object->>'kind', n.kind::text) as kind, n.name as title
    from board_node n join board_page p on p.id = n.page_id
    where p.board_id = ${boardId}
  `;
  return {
    sections: nodes.filter(({ kind }) => kind === "section").map(({ title }) => title),
    images: nodes.filter(({ kind }) => kind === "image").length,
  };
}

test("STA-01 to STA-16: words, a reference, the browser's way, and the board holds it", async ({
  newContext,
  unique,
  trackAccount,
}) => {
  test.setTimeout(120_000);
  const email = `${unique("start")}@example.com`;
  trackAccount(email);
  const page = await (await newContext({ userAgent: MAC })).newPage();
  await page.goto(paths.en.login);
  await signInWithOtp(page, "en", email);
  await expect(heading(page, "start.arrival.title")).toBeVisible();
  await expectAccessible(page);
  await beginStart(page, WORDS);

  await expect(heading(page, "start.references.title")).toBeVisible();
  await expect(sentence(page)).toHaveValue(WORDS);
  await expectAccessible(page);
  await chooseFirst(page);

  // STA-06: an address is attached, and is taken only over https.
  await button(page, "start.references.pasteLink").click();
  const link = page.getByLabel(t("en", "start.references.link"));
  await link.fill("http://example.com");
  await button(page, "start.references.linkAdd").click();
  await expect(page.getByText(t("en", "start.references.linkRefused"))).toBeVisible();
  await link.fill("https://example.com/chairs");
  await button(page, "start.references.linkAdd").click();
  await expect(page.getByText("example.com", { exact: true })).toBeVisible();

  // STA-14: another browser is held by nothing, and its start goes on at the same step, with the same words and references.
  const other = await (await newContext({ userAgent: MAC })).newPage();
  await other.goto(paths.en.login);
  await signInWithOtp(other, "en", email);
  await expect(heading(other, "start.arrival.title")).toBeVisible();
  await other.goto(paths.en.start);
  await expect(sentence(other)).toHaveValue(WORDS);
  await expect(other.getByText("example.com", { exact: true })).toBeVisible();
  await expect(
    other
      .getByRole("region", { name: t("en", "start.references.wall") })
      .getByRole("button", { pressed: true }),
  ).toHaveCount(1);

  await button(page, "start.references.next").click();
  // STA-10: the app, for this processor or the other.
  await expect(heading(page, "start.app.macTitle")).toBeVisible();
  await expect(page.locator('a[href$="arm64.dmg"]')).toBeVisible();
  await expect(page.locator('a[href$="x64.dmg"]')).toBeVisible();
  await expectAccessible(page);
  await other.reload();
  await expect(heading(other, "start.app.macTitle")).toBeVisible();

  // STA-13: the address to paste, then the board, which has the picture in a section of its own.
  await button(page, "start.app.browser").click();
  await expect(heading(page, "start.connect.title")).toBeVisible();
  await button(page, "start.connect.open").click();
  await expect(page).toHaveURL(BOARD);
  const [, boardId = ""] = BOARD.exec(page.url()) ?? [];
  // STA-09.
  expect(await boardHolds(boardId)).toEqual({ sections: ["References"], images: 1 });

  // STA-16: ended, it never comes back, in this browser or the other.
  await page.goto(paths.en.dashboard);
  await expect(heading(page, "start.arrival.title")).toBeVisible();
  await expect(button(page, "dashboard.welcome.continue")).toBeHidden();
  await other.goto(paths.en.dashboard);
  await expect(heading(other, "start.arrival.title")).toBeVisible();
});

test("STA-07: an image dropped anywhere is attached, and on the board", async ({
  page,
  unique,
  trackAccount,
}) => {
  const email = `${unique("start-drop")}@example.com`;
  trackAccount(email);
  await page.goto(paths.en.login);
  await signInWithOtp(page, "en", email);
  await beginStart(page, WORDS);
  const kept = page.waitForResponse(
    (answer) => answer.url().endsWith("/api/v1/start") && answer.request().method() === "PATCH",
  );
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 60;
    canvas.getContext("2d")?.fillRect(0, 0, 80, 60);
    const blob = await new Promise<Blob | null>((made) => canvas.toBlob(made, "image/png"));
    const held = new DataTransfer();
    held.items.add(new File([blob ?? ""], "chair.png", { type: "image/png" }));
    document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: held, bubbles: true }));
  });
  expect((await kept).ok()).toBe(true);
  await expect(attached(page).getByRole("img", { name: "chair.png" })).toBeVisible();
  // Seen again from the board, whose file it is.
  await page.reload();
  await expect(attached(page).getByRole("img", { name: "chair.png" })).toBeVisible();
  const [row] = await sql()<{ board_id: string }[]>`
    select s.board_id from start s join "user" u on u.id = s.user_id where u.email = ${email}
  `;
  // STA-15: a link to the board opens it, whatever the start's step.
  await page.goto(`/boards/${row?.board_id}`);
  await expect(page).toHaveURL(BOARD);
  expect(await boardHolds(row?.board_id ?? "")).toEqual({ sections: ["References"], images: 1 });
  // STA-14: the home holds nobody in a start, which goes on where it was left.
  await page.goto(paths.en.dashboard);
  await expect(heading(page, "start.arrival.title")).toBeVisible();
  await page.goto(paths.en.start);
  await expect(attached(page).getByRole("img", { name: "chair.png" })).toBeVisible();
});

test("STA-17, STA-21, STA-27: in the app, the first agent ready asks, then draws, and the board opens", async ({
  newContext,
  unique,
  trackAccount,
}) => {
  const email = `${unique("start-app")}@example.com`;
  trackAccount(email);
  const page = await (await newContext({ userAgent: IN_THE_APP })).newPage();
  const runs: LocalRunInput[] = [];
  await page.exposeFunction("__run", (input: LocalRunInput) => void runs.push(input));
  await page.addInitScript((name) => {
    const asked = (window as unknown as { __run: (input: unknown) => Promise<void> }).__run;
    const heard = new Set<(run: unknown) => void>();
    let refusals = 1;
    Reflect.set(window, name, {
      agents: async () => [
        { id: "claude-code", state: "signed-out", plan: null },
        { id: "codex", state: "ready", plan: "ChatGPT" },
      ],
      keepKey: async () => true,
      brief: async (input: { boardId: string }) => {
        if (refusals-- > 0) return { ok: false, fault: "refused" };
        const run = { boardId: input.boardId, agent: "codex", startedAt: "2026-12-28T00:00:00Z" };
        const questions = [{ ask: "Who is it for?", answers: ["Architects", "Families"] }];
        const moments = [
          { kind: "asked", words: "" },
          { kind: "wondered", understood: "One chair, sold by itself.", questions },
          { kind: "ended", fault: null },
        ];
        setTimeout(() => {
          for (const tell of heard) tell({ ...run, running: false, moments });
        }, 300);
        return { ok: true };
      },
      run: async (input: unknown) => {
        await asked(input);
        return { ok: true };
      },
      stop: async () => {},
      runOf: async () => null,
      onRun: (tell: (run: unknown) => void) => {
        heard.add(tell);
        return () => heard.delete(tell);
      },
    });
  }, LOCAL_AGENTS_BRIDGE);
  await page.goto(paths.en.login);
  await signInWithOtp(page, "en", email);
  await beginStart(page, WORDS);
  await chooseFirst(page);
  await button(page, "start.references.next").click();

  // The app is there already: its step is passed over.
  await expect(heading(page, "start.agent.title")).toBeVisible();
  await expect(page.getByRole("button", { name: /Codex/, pressed: true })).toBeVisible();
  // STA-18.
  await expect(page.getByText("claude auth login")).toBeVisible();
  await expectAccessible(page);
  await button(page, "start.agent.draw").click();
  await expect(page.getByText(t("en", "start.agent.faults.refused"))).toBeVisible();
  await button(page, "start.agent.draw").click();
  // STA-27: it says what it understood, and asks.
  await expect(page.getByRole("heading", { name: "One chair, sold by itself." })).toBeVisible();
  await page.getByRole("button", { name: "Architects" }).click();
  await expectAccessible(page);
  await button(page, "start.agent.draw").click();
  await expect(page).toHaveURL(BOARD);
  const [, boardId] = BOARD.exec(page.url()) ?? [];
  expect(runs).toHaveLength(1);
  expect(runs[0]?.words).toContain("- Who is it for? Architects");
  expect(runs[0]).toMatchObject({ agent: "codex", boardId, links: [] });
  expect(runs[0]?.words).toContain(WORDS);
  expect(runs[0]?.words).toContain('"References"');
});

test("every step fits a phone, the browser's way first", async ({ page, unique, trackAccount }) => {
  const email = `${unique("start-phone")}@example.com`;
  trackAccount(email);
  await page.goto(paths.en.login);
  await signInWithOtp(page, "en", email);
  await expect(heading(page, "start.arrival.title")).toBeVisible();
  await expectFitsPhone(page);
  await beginStart(page, WORDS);
  await expectFitsPhone(page);
  await button(page, "start.references.skip").click();
  await expect(button(page, "start.back")).toBeVisible();
  await expectFitsPhone(page);
});

test("STA-08, STA-16: skipped all the way, the board opens with the words alone", async ({
  page,
  unique,
  trackAccount,
}) => {
  const email = `${unique("start-skip")}@example.com`;
  trackAccount(email);
  await page.goto(paths.en.login);
  await signInWithOtp(page, "en", email);
  await finishOnboarding(page);
  await expect(heading(page, "start.arrival.title")).toBeVisible();
});

test("STA-24, STA-25: what is written on the landing goes on once signed in, new here or not", async ({
  page,
  unique,
  trackAccount,
}) => {
  test.setTimeout(120_000);
  const email = `${unique("landing")}@example.com`;
  trackAccount(email);
  const write = async (words: string) => {
    await page.goto(paths.en.home);
    const field = page.getByRole("textbox", { name: "What are we making?" }).first();
    await field.click();
    await field.fill(words);
    await field.press("Enter");
  };
  await write(WORDS);
  await expect(page).toHaveURL(new RegExp(`${paths.en.login}\\?`));
  await signInWithOtp(page, "en", email);
  await expect(heading(page, "start.references.title")).toBeVisible();
  await expect(sentence(page)).toHaveValue(WORDS);

  await write("An app that lends tools between neighbours");
  await expect(heading(page, "start.references.title")).toBeVisible();
  await expect(sentence(page)).toHaveValue("An app that lends tools between neighbours");
});
