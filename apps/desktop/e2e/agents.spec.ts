import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LocalAgentsBridge, LocalRun } from "@app/types/modules/agents/local";
import { type ElectronApplication, expect, type Page, type TestInfo } from "@playwright/test";
import { signIn, test } from "./desktop";

/** The agents of the machine, played by two scripts: no real one is found, nor started. */

const BOARD = "0b0e8c1e-6d0a-4a57-9f0f-3a3b6f1f0c11";
const ORGANIZATION = "org-1";
const ask = {
  agent: "claude-code" as const,
  organizationId: ORGANIZATION,
  boardId: BOARD,
  words: "A page for my bakery",
  links: ["https://example.com/pricing"],
};

const LINES = {
  claude: [
    '{"type":"system","subtype":"init","session_id":"s-1","tools":["WebFetch","mcp__boardy__write"],"mcp_servers":[{"name":"boardy","status":"connected"}]}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"mcp__boardy__write","input":{"path":"a.html"}}]}}',
    '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1"}]}}',
    '{"type":"assistant","message":{"content":[{"type":"text","text":"It is there."}]}}',
    '{"type":"result","is_error":false}',
  ],
  codex: [
    '{"type":"thread.started","thread_id":"t-1"}',
    '{"type":"item.completed","item":{"id":"i","type":"agent_message","text":"It is there."}}',
    '{"type":"turn.completed"}',
  ],
};

/** Puts the stand-ins in the one folder the app looks in, and reads what each was started with. */
function programs(info: TestInfo) {
  const folder = info.outputPath("data", "programs");
  mkdirSync(folder, { recursive: true });
  const at = (name: string) => join(folder, name);
  const install = (name: keyof typeof LINES, status: string) => {
    writeFileSync(
      at(name),
      `#!/bin/sh
case "$1 $2" in
  "auth status"|"login status") echo '${status}'; exit 0 ;;
esac
printf '%s\\n' "$@" > "${at(name)}.arguments"
env > "${at(name)}.environment"
pwd > "${at(name)}.folder"
cat > "${at(name)}.words"
if grep -q "keep going" "${at(name)}.words"; then
  sleep 300 &
  echo "$!" > "${at(name)}.child"
  wait
fi
${LINES[name].map((line) => `echo '${line}'`).join("\n")}
`,
    );
    chmodSync(at(name), 0o755);
  };
  const read = (file: string) => (existsSync(at(file)) ? readFileSync(at(file), "utf8") : "");
  return { install, read };
}

/** The app's own question, answered with nothing shown, and how many times it was put. */
async function answerStart(app: ElectronApplication, answer: 0 | 1) {
  await app.evaluate(({ dialog }, response) => {
    const asked: string[] = [];
    Object.assign(globalThis, { asked });
    dialog.showMessageBox = (async (_window: unknown, { message }: { message: string }) => {
      asked.push(message);
      return { response, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  }, answer);
  return () => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
}

type Asked = {
  [Name in keyof Omit<LocalAgentsBridge, "hosted" | "remarks">]: Parameters<
    NonNullable<LocalAgentsBridge[Name]>
  >;
};
/** Calls the bridge as the page does. */
const call = <Name extends "agents" | "keepKey" | "run" | "stop" | "runOf">(
  page: Page,
  name: Name,
  ...given: Asked[Name]
) =>
  page.evaluate(
    ([name, given]) => {
      const { boardyDesktop } = window as unknown as {
        boardyDesktop: Record<string, (...given: unknown[]) => Promise<unknown>>;
      };
      return boardyDesktop[name as string]?.(...(given as unknown[]));
    },
    [name, given] as const,
  ) as ReturnType<LocalAgentsBridge[Name]>;

const kinds = (run: LocalRun | null) => run?.moments.map(({ kind }) => kind);
const running = (pid: string) => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
};

async function home(app: ElectronApplication): Promise<Page> {
  await expect
    .poll(() => app.windows().some((page) => page.url().endsWith("/dashboard")))
    .toBe(true);
  return app.windows().find((page) => page.url().endsWith("/dashboard")) as Page;
}

test("a page has the agents of the machine draw, once the person agreed", async ({
  desktop,
}, info) => {
  const { install, read } = programs(info);
  install("claude", '{"loggedIn":true,"subscriptionType":"max","email":"ana@example.test"}');
  let app = await desktop.start({ env: { ANTHROPIC_API_KEY: "sk-of-the-person" } });
  await signIn(app, desktop.site);
  let page = await home(app);

  expect(await call(page, "agents")).toEqual([
    { id: "claude-code", state: "ready", plan: "max" },
    { id: "codex", state: "missing", plan: null },
    { id: "anthropic-key", state: "missing", plan: null },
    { id: "openai-key", state: "missing", plan: null },
  ]);
  expect(await call(page, "run", { ...ask, agent: "codex" })).toEqual({
    ok: false,
    fault: "missing",
  });

  // Refused, nothing starts and no link is made.
  await answerStart(app, 1);
  expect(await call(page, "run", ask)).toEqual({ ok: false, fault: "refused" });
  expect(desktop.site.links.size).toBe(0);
  expect(read("claude.words")).toBe("");

  const asked = await answerStart(app, 0);
  await page.evaluate(() => {
    const heard: unknown[] = [];
    Object.assign(window, { heard });
    (window as unknown as { boardyDesktop: LocalAgentsBridge }).boardyDesktop.onRun((run) =>
      heard.push(run.running),
    );
  });
  expect(await call(page, "run", ask)).toEqual({ ok: true });
  await expect
    .poll(async () => kinds(await call(page, "runOf", BOARD)))
    .toEqual(["asked", "did", "said", "ended"]);
  const heard = await page.evaluate(() => (window as unknown as { heard: boolean[] }).heard);
  expect(heard.at(0)).toBe(true);
  expect(heard.at(-1)).toBe(false);

  // Neither the words nor the secret are in what any program of the machine may read.
  const [link] = desktop.site.links.values();
  expect(link?.organization).toBe(ORGANIZATION);
  expect(link?.body).toMatchObject({ kind: "connector", whole: true });
  expect(JSON.stringify(link?.body)).not.toMatch(/delete|invite/);
  expect(read("claude.arguments")).toContain("WebFetch(domain:example.com)");
  expect(read("claude.arguments")).not.toContain("bakery");
  expect(read("claude.arguments")).not.toContain(link?.secret);
  expect(read("claude.words")).toContain("A page for my bakery");
  expect(read("claude.environment")).toContain(`BOARDY_LINK=${link?.secret}`);
  expect(read("claude.environment")).not.toContain("sk-of-the-person");
  expect(read("claude.folder").trim()).toMatch(/data\/agents$/);

  // The conversation goes on, with the same link and no second question.
  await call(page, "run", { ...ask, words: "Warmer" });
  await expect.poll(() => read("claude.arguments")).toContain("--resume\ns-1");
  await expect.poll(async () => (await call(page, "runOf", BOARD))?.running).toBe(false);
  expect(await asked()).toHaveLength(1);
  expect(desktop.site.links.size).toBe(1);

  // A remark is handed to its link, so that it answers in the thread.
  const thread = "3f1d1f0e-9f55-4c0f-8a51-6b1f0a9d2c77";
  expect(await call(page, "run", { ...ask, thread })).toEqual({ ok: true });
  await expect.poll(async () => (await call(page, "runOf", BOARD))?.running).toBe(false);
  expect(desktop.site.handed).toEqual([{ thread, agentLinkId: [...desktop.site.links.keys()][0] }]);
  expect(read("claude.words")).toContain(`as the thread ${thread}`);

  // The person withdrew the link: another is made.
  desktop.site.links.clear();
  await call(page, "run", ask);
  expect(desktop.site.links.size).toBe(1);

  // Remembered where the system has a safe, which a headless Linux has not.
  if (process.platform !== "darwin") return;
  app = await desktop.start();
  page = await home(app);
  const again = await answerStart(app, 1);
  expect(await call(page, "run", ask)).toEqual({ ok: true });
  expect(await again()).toEqual([]);
  expect(desktop.site.links.size).toBe(1);
});

test("Codex draws too, and one signed out says so", async ({ desktop }, info) => {
  const { install, read } = programs(info);
  install("claude", '{"loggedIn":false}');
  install("codex", "Logged in using ChatGPT");
  const app = await desktop.start();
  await signIn(app, desktop.site);
  const page = await home(app);
  await answerStart(app, 0);
  expect((await call(page, "agents")).slice(0, 2)).toEqual([
    { id: "claude-code", state: "signed-out", plan: null },
    { id: "codex", state: "ready", plan: "ChatGPT" },
  ]);
  expect(await call(page, "run", ask)).toEqual({ ok: false, fault: "signed-out" });
  expect(await call(page, "run", { ...ask, agent: "codex" })).toEqual({ ok: true });
  await expect
    .poll(async () => kinds(await call(page, "runOf", BOARD)))
    .toEqual(["asked", "said", "ended"]);
  expect(read("codex.arguments")).toContain("--sandbox\nread-only");
  expect(read("codex.arguments")).not.toMatch(/bakery|cb_made/);
});

test("a run stops with all it started, by the person, a sign-out or a quit", async ({
  desktop,
}, info) => {
  const { install, read } = programs(info);
  install("claude", '{"loggedIn":true,"subscriptionType":"max"}');
  let app = await desktop.start();
  await signIn(app, desktop.site);
  let page = await home(app);
  const long = { ...ask, words: "keep going" };
  /** Starts one that never ends by itself, and answers the program that it started in turn. */
  const begin = async () => {
    const before = read("claude.child");
    await answerStart(app, 0);
    expect(await call(page, "run", long)).toEqual({ ok: true });
    await expect.poll(() => read("claude.child")).not.toBe(before);
    const child = read("claude.child").trim();
    expect(running(child)).toBe(true);
    return child;
  };

  const first = await begin();
  expect(await call(page, "run", ask)).toEqual({ ok: false, fault: "busy" });
  await call(page, "stop", BOARD);
  await expect.poll(() => running(first)).toBe(false);
  expect((await call(page, "runOf", BOARD))?.moments.at(-1)).toEqual({
    kind: "ended",
    fault: "stopped",
  });

  // The link goes with the session, withdrawn while it still may be.
  const second = await begin();
  expect(desktop.site.links.size).toBe(1);
  await page.evaluate(() => fetch("/api/auth/sign-out", { method: "POST" }));
  await expect.poll(() => running(second)).toBe(false);
  expect(desktop.site.links.size).toBe(0);
  await expect.poll(() => call(page, "runOf", BOARD)).toBeNull();
  await expect.poll(() => existsSync(info.outputPath("data", "agents.safe"))).toBe(false);
  await expect.poll(() => existsSync(info.outputPath("data", "agents-said", "me"))).toBe(false);

  await app.close();
  app = await desktop.start();
  await signIn(app, desktop.site);
  page = await home(app);
  const third = await begin();
  await app.close();
  await expect.poll(() => running(third)).toBe(false);

  // What was said on the board is found again, as something that did not finish.
  app = await desktop.start();
  page = await home(app);
  const found = await call(page, "runOf", BOARD);
  expect(found?.running).toBe(false);
  expect(found?.moments[0]).toEqual({ kind: "asked", words: "keep going" });
  expect(found?.moments.at(-1)).toEqual({ kind: "ended", fault: "unknown" });
});

test("the machine's agents are out of a frame's reach, and of a message of another form", async ({
  desktop,
}) => {
  const app = await desktop.start();
  await signIn(app, desktop.site);
  const page = await home(app);
  await page.evaluate(() => {
    for (const [name, sandbox] of [
      ["same", null],
      ["screen", "allow-scripts"],
    ] as const) {
      const frame = document.createElement("iframe");
      frame.name = name;
      if (sandbox) frame.setAttribute("sandbox", sandbox);
      frame.src = "/shared";
      document.body.append(frame);
    }
  });
  for (const name of ["same", "screen"]) {
    await expect.poll(() => page.frame(name)?.url()).toMatch(/\/shared$/);
    expect(await page.frame(name)?.evaluate(() => "boardyDesktop" in window)).toBe(false);
  }
  const refused = (given: unknown) =>
    page.evaluate(
      (asked) =>
        (window as unknown as { boardyDesktop: LocalAgentsBridge }).boardyDesktop
          .run(asked as never)
          .then(
            () => false,
            () => true,
          ),
      given,
    );
  expect(await refused({ ...ask, command: "ls" })).toBe(true);
  expect(await refused({ ...ask, links: ["file:///etc/passwd"] })).toBe(true);
});

test("a key is kept by the system's safe, and forgotten", async ({ desktop }, info) => {
  test.skip(process.platform !== "darwin", "A headless Linux has no safe");
  let app = await desktop.start();
  await signIn(app, desktop.site);
  let page = await home(app);
  const state = async () =>
    (await call(page, "agents")).find(({ id }) => id === "anthropic-key")?.state;
  expect(await call(page, "keepKey", { id: "anthropic-key", key: "sk-of-the-person" })).toBe(true);
  expect(await state()).toBe("ready");
  expect(readFileSync(info.outputPath("data", "agents.safe"), "latin1")).not.toContain("sk-of");
  // The provider cannot reach a connector that runs on this machine.
  expect(await call(page, "run", { ...ask, agent: "anthropic-key" })).toEqual({
    ok: false,
    fault: "offline",
  });
  app = await desktop.start();
  page = await home(app);
  expect(await state()).toBe("ready");
  expect(await call(page, "keepKey", { id: "anthropic-key", key: null })).toBe(true);
  expect(await state()).toBe("missing");
});
