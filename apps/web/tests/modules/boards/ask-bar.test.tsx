import { afterEach, expect, it } from "bun:test";
import {
  LOCAL_AGENTS_BRIDGE,
  type LocalAgent,
  type LocalAgentsBridge,
  type LocalRun,
  type LocalRunAnswer,
  type LocalRunInput,
  type LocalRunMoment,
} from "@app/types/modules/agents/local";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { useLocalRun, useReadyAgents } from "@/lib/local-agents";
import { AskBar } from "@/modules/boards/components/ask-bar";
import { lightOf } from "@/modules/boards/components/ask-doing";
import {
  addressOf,
  type Given,
  wordsOfRemark,
  wordsWith,
} from "@/modules/boards/components/ask-given";
import { PIN_EVENT, type ToPin } from "@/modules/boards/components/board-events";
import { useAsk } from "@/modules/boards/components/use-ask";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const CLAUDE: LocalAgent = { id: "claude-code", state: "ready", plan: "max" };
const CODEX: LocalAgent = { id: "codex", state: "ready", plan: "ChatGPT" };

const runWith = (moments: LocalRunMoment[], running = true): LocalRun => ({
  boardId: BOARD,
  agent: "claude-code",
  running,
  startedAt: "2026-12-28T00:00:00.000Z",
  moments: [{ kind: "asked", words: "A room" }, ...moments],
});

/** The desktop app, as its contract says it (`packages/types`, `agents/local.ts`). */
function bridge({
  agents = [CLAUDE],
  now = null,
  answer = { ok: true },
}: {
  agents?: readonly LocalAgent[];
  now?: LocalRun | null;
  answer?: LocalRunAnswer;
} = {}) {
  const held = {
    runs: [] as LocalRunInput[],
    asked: [] as string[],
    stops: [] as string[],
    tell: (_run: LocalRun) => {},
  };
  const made: LocalAgentsBridge = {
    agents: async () => agents,
    keepKey: async () => true,
    run: async (input) => {
      held.runs.push(input);
      return answer;
    },
    stop: async (boardId) => {
      held.stops.push(boardId);
    },
    tools: async (agent) => {
      held.asked.push(agent);
      return [
        { name: "github", state: "ready" },
        { name: "higgsfield", state: "signed-out" },
      ];
    },
    runOf: async () => now,
    onRun: (listener) => {
      held.tell = (run) => act(() => listener(run));
      return () => {};
    },
  };
  Reflect.set(window, LOCAL_AGENTS_BRIDGE, made);
  return held;
}
afterEach(() => {
  Reflect.deleteProperty(window, LOCAL_AGENTS_BRIDGE);
});

function Board({ opened = false }: { opened?: boolean }) {
  const agents = useReadyAgents();
  const run = useLocalRun(BOARD);
  const [open, setOpen] = useState(opened);
  const [given, setGiven] = useState<readonly Given[]>([]);
  const ask = useAsk({ boardId: BOARD, organizationId: ORGANIZATION_A, agents, run });
  return agents.length > 0 ? (
    <AskBar
      boardId={BOARD}
      about="Lund armchair"
      given={given}
      onGiven={setGiven}
      onReference={() => {}}
      agents={agents}
      ask={ask}
      marks={{ claude: null, openai: null }}
      run={run}
      titleOf={(path) => (path === "home.html" ? "Home" : undefined)}
      open={open}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
    />
  ) : (
    <p>no agent</p>
  );
}
const field = () => screen.findByRole("textbox", { name: t("boards.board.ask.words") });
const LINK_REFERENCE: Given = { kind: "image", id: "i", name: "room.png", src: "blob:room" };

it("BRD-75: with no agent ready on this machine, nothing offers to ask one", async () => {
  renderWithProviders(<Board opened />);
  expect(await screen.findByText("no agent")).not.toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("BRD-75: the sentence goes to the agent of this machine, on this board, and Escape gives the bar back", async () => {
  const held = bridge();
  renderWithProviders(<Board opened />);
  await userEvent.type(await field(), "Give the chair a real room{Enter}");
  await waitFor(() => expect(held.runs).toHaveLength(1));
  expect(held.runs[0]).toMatchObject({
    agent: "claude-code",
    organizationId: ORGANIZATION_A,
    boardId: BOARD,
    words: "Give the chair a real room",
  });
  expect(((await field()) as HTMLTextAreaElement).value).toBe("");
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("BRD-76, ASK-05: what it does is said in a line, it is stopped there, and nothing is sent meanwhile", async () => {
  const held = bridge({ now: runWith([]) });
  // Drawing since the start: the field opens by itself.
  renderWithProviders(<Board />);
  expect(await screen.findByText(t("boards.board.ask.doing.reading"))).not.toBeNull();
  held.tell(runWith([{ kind: "did", tool: "write", screens: ["home.html"] }]));
  expect(
    screen.getByText(t("boards.board.ask.doingOn.drawing", { screen: "Home" })),
  ).not.toBeNull();
  held.tell(runWith([{ kind: "used", tool: "github" }]));
  expect(screen.getByText(t("boards.board.ask.doing.using", { tool: "github" }))).not.toBeNull();
  await userEvent.type(await field(), "And a lamp{Enter}");
  expect(held.runs).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: t("boards.board.ask.stop") }));
  expect(held.stops).toEqual([BOARD]);

  held.tell(
    runWith(
      [
        { kind: "said", text: "Three rooms are on the board." },
        { kind: "ended", fault: null },
      ],
      false,
    ),
  );
  expect(screen.getByRole("status").textContent).toBe("Three rooms are on the board.");
  // The words typed while it drew are still there to send.
  expect(((await field()) as HTMLTextAreaElement).value).toBe("And a lamp");
});

it("a run refused says why and keeps the words; another agent ready may be chosen", async () => {
  const held = bridge({ agents: [CLAUDE, CODEX], answer: { ok: false, fault: "limit" } });
  renderWithProviders(<Board opened />);
  await userEvent.click(
    await screen.findByRole("button", {
      name: t("boards.board.ask.who", { agent: "Claude Code" }),
    }),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: "Codex" }));
  await userEvent.type(await field(), "A room{Enter}");
  expect((await screen.findByRole("alert")).textContent).toBe(t("boards.board.ask.faults.limit"));
  expect(held.runs.map(({ agent }) => agent)).toEqual(["codex"]);
  expect(((await field()) as HTMLTextAreaElement).value).toBe("A room");
});

it("BRD-76: the light stands on the screen written last, and goes out at the end", () => {
  const wrote = (path: string): LocalRunMoment => ({ kind: "did", tool: "write", screens: [path] });
  expect(lightOf(runWith([]))).toBeNull();
  const context: LocalRunMoment = { kind: "did", tool: "context", screens: [] };
  expect(lightOf(runWith([wrote("a.html"), wrote("b.html"), context]))).toBe("b.html");
  expect(lightOf(runWith([wrote("a.html"), { kind: "ended", fault: null }], false))).toBeNull();
  // What was written for the sentence before is not where it works now.
  expect(lightOf(runWith([wrote("a.html"), { kind: "asked", words: "More" }]))).toBeNull();
});

const plus = (key: string) => t(`boards.board.ask.plus.${key}` as "boards.board.ask.plus.open");
const openPlus = async () =>
  userEvent.click(await screen.findByRole("button", { name: plus("open") }));

it("ASK-02, ASK-03: every tool is off until it is turned on, and the run is given that one alone", async () => {
  const held = bridge();
  installApi({ "GET /api/v1/library": () => ({ data: success([]) }) });
  renderWithProviders(<Board opened />, { queryClient: signedInCache() });
  await userEvent.type(await field(), "A room{Enter}");
  await waitFor(() => expect(held.runs).toHaveLength(1));
  // Read as the panel opens, and nothing said of them to an app that would not know the field.
  expect(held.asked).toEqual([]);
  expect(held.runs[0]).not.toHaveProperty("tools");

  await openPlus();
  const github = await screen.findByRole("button", { name: "github" });
  expect(github.getAttribute("aria-pressed")).toBe("false");
  await userEvent.click(github);
  expect(github.getAttribute("aria-pressed")).toBe("true");
  // One the program has no sign-in for says so, and stays off.
  const out = screen.getByRole("button", { name: /^higgsfield\. / });
  await userEvent.click(out);
  expect(out.getAttribute("aria-pressed")).toBe("false");
  await userEvent.keyboard("{Escape}");
  await userEvent.type(await field(), "Another{Enter}");
  await waitFor(() => expect(held.runs).toHaveLength(2));
  expect(held.runs[1]?.tools).toEqual(["github"]);
});

it("ASK-01: an address goes with the sentence, and is taken out by a press", async () => {
  const held = bridge();
  installApi({ "GET /api/v1/library": () => ({ data: success([]) }) });
  renderWithProviders(<Board opened />, { queryClient: signedInCache() });
  await openPlus();
  await userEvent.type(
    await screen.findByRole("searchbox", { name: plus("search") }),
    "example.com/chairs{Enter}",
  );
  await userEvent.type(await field(), "Like this{Enter}");
  await waitFor(() => expect(held.runs).toHaveLength(1));
  expect(held.runs[0]?.links).toEqual(["https://example.com/chairs"]);
  // Sent, it leaves with the words.
  expect(screen.queryByText("example.com")).toBeNull();
});

it("ASK-01: an image goes on the board with the references, and joins the sentence once it is there", async () => {
  const held = bridge();
  installApi({ "GET /api/v1/library": () => ({ data: success([]) }) });
  let isTaken = true;
  const asked: ToPin[] = [];
  const canvas = (event: Event) => {
    event.preventDefault();
    const pin = (event as CustomEvent<ToPin>).detail;
    asked.push(pin);
    pin.done(isTaken);
  };
  window.addEventListener(PIN_EVENT, canvas);
  renderWithProviders(<Board opened />, { queryClient: signedInCache() });
  await field();
  const chooser = document.querySelector('input[type="file"]');
  if (!(chooser instanceof HTMLInputElement)) throw new Error("nothing takes an image");
  const send = (name: string) =>
    userEvent.upload(chooser, new File(["x"], name, { type: "image/png" }));
  await send("Kitchen.png");
  expect(await screen.findByRole("button", { name: /Kitchen\.png/ })).not.toBeNull();
  // Refused, it is no part of what the agent is told.
  isTaken = false;
  await send("Broken.png");
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(asked.map(({ one, at, isQuiet }) => [one.kind, at, isQuiet])).toEqual([
    ["file", null, true],
    ["file", null, true],
  ]);
  await userEvent.type(await field(), "Use my photo{Enter}");
  await waitFor(() => expect(held.runs).toHaveLength(1));
  expect(held.runs[0]?.words).toContain('"Kitchen.png"');
  expect(held.runs[0]?.words).not.toContain("Broken.png");
  window.removeEventListener(PIN_EVENT, canvas);
});

it("ASK-01: what is typed in the plus is an address over https, or words to look for", () => {
  expect(addressOf("example.com")).toBe("https://example.com/");
  expect(addressOf("https://example.com/a?b=c")).toBe("https://example.com/a?b=c");
  for (const other of ["github", "http://example.com", "javascript:alert(1.5)", "a b.com", "1.5"])
    expect(addressOf(other)).toBeNull();
});

it("the words sent stay under what the app takes, what they point at kept whole", () => {
  const image: Given = { kind: "image", id: "1", name: "chair-1.png", src: "blob:x" };
  const sent = wordsWith("x".repeat(9000), [image]);
  expect(sent.length).toBeLessThanOrEqual(8000);
  expect(sent).toContain("chair-1.png");
  expect(wordsWith("Bigger", [{ kind: "link", id: "2", url: "https://example.com" }])).toBe(
    "Bigger",
  );
});

it("BRD-77: the conversation opens over the field, its thinking folded, and the field closes by its cross", async () => {
  bridge({
    now: runWith(
      [
        { kind: "said", text: "One big title, two colours.", thought: true },
        { kind: "did", tool: "write", screens: ["home.html"] },
        { kind: "did", tool: "replace", screens: ["home.html", "cart.html"] },
        { kind: "said", text: "Two rooms are on the board." },
        { kind: "ended", fault: null },
        { kind: "asked", words: wordsWith("Warmer", [LINK_REFERENCE]) },
        { kind: "ended", fault: "stopped" },
      ],
      false,
    ),
  });
  renderWithProviders(<Board opened />);
  await userEvent.click(
    await screen.findByRole("button", { name: t("boards.board.ask.talk.show") }),
  );
  const talk = screen.getByRole("log", { name: t("boards.board.ask.talk.title") });
  expect(talk.textContent).toContain("A room");
  expect(talk.textContent).toContain("Two rooms are on the board.");
  // The person's words alone: what the page told the agent beside them is not theirs.
  expect(talk.textContent).toContain("Warmer");
  expect(talk.textContent).not.toContain("With this go");
  expect(talk.textContent).toContain(t("boards.board.ask.stopped"));
  const how = talk.querySelector("details");
  expect(how?.open).toBe(false);
  expect(how?.querySelector("summary")?.textContent).toBe(
    t("boards.board.ask.talk.drew", { count: 2 }),
  );
  expect([...(how?.querySelectorAll("li") ?? [])].map(({ textContent }) => textContent)).toEqual([
    "One big title, two colours.",
    t("boards.board.ask.talk.didOn.drawing", { screens: "Home and cart.html" }),
  ]);
  await userEvent.click(screen.getByRole("button", { name: t("boards.board.ask.close") }));
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("CMT-17: a remark is given with where it stands and what was said before it", () => {
  const said = (body: string, name: string) => ({
    id: crypto.randomUUID(),
    author: { id: null, name, agent: null },
    body,
    createdAt: "2026-12-28T00:00:00.000Z",
  });
  const words = wordsOfRemark(
    {
      id: crypto.randomUUID(),
      boardId: BOARD,
      screen: { id: crypto.randomUUID(), title: "Home", pageId: crypto.randomUUID() },
      x: 0.421,
      y: 0.08,
      element: { id: "e1", kind: "button", words: "Order", lost: false },
      comments: [said("Too low", "Lea"), said("Yes, higher please", "Ana")],
      handedTo: null,
      handedByMe: false,
      handledAt: null,
      resolvedAt: null,
      createdAt: "2026-12-28T00:00:00.000Z",
    },
    "home.html",
  );
  expect(words).toBe(
    `Yes, higher please

(For the agent.)
This is a remark pinned on the screen "Home" (home.html), on its button "Order", 42 % across and 8 % down.
Said before it in the thread:
- Lea: Too low`,
  );
});
