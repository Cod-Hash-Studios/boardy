import { afterEach, expect, it } from "bun:test";
import {
  LOCAL_AGENTS_BRIDGE,
  type LocalAgent,
  type LocalAgentsBridge,
  type LocalKeyInput,
  type LocalRun,
  type LocalRunAnswer,
  type LocalRunInput,
  type LocalRunMoment,
} from "@app/types/modules/agents/local";
import type { StartDTO } from "@app/types/modules/start/dto";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import type { LibraryPicture } from "@/components/references/picture";
import { Start } from "@/modules/start/components/start";
import type { System } from "@/modules/start/lib/system";
import { installApi, success } from "../../helpers/api";
import { signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const ORGANIZATION = "00000000-0000-4000-8000-0000000000a1";
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const START: StartDTO = {
  step: "agent",
  words: "A page for a wooden chair",
  references: [
    {
      kind: "library",
      id: "00000000-0000-4000-8000-0000000000c1",
      picture: "chair",
      keep: ["title", "green"],
    },
    { kind: "link", id: "00000000-0000-4000-8000-0000000000c2", url: "https://example.com/chairs" },
  ],
  organizationId: ORGANIZATION,
  board: { id: BOARD, name: "Wooden chair" },
};
const CHAIR: LibraryPicture = {
  id: "chair",
  title: "Lund chair",
  small: "/s.webp",
  medium: "/m.webp",
  large: "/l.webp",
  width: 1200,
  height: 900,
  keep: [
    { id: "title", label: "the giant title", area: { x: 1, y: 7, w: 98, h: 47 } },
    { id: "green", label: "the green", swatch: "#0a7f4f" },
  ],
};
const CLAUDE: LocalAgent = { id: "claude-code", state: "ready", plan: "max" };
const CODEX_OUT: LocalAgent = { id: "codex", state: "signed-out", plan: null };

/** The desktop app's bridge, as its contract says it (`packages/types`, `agents/local.ts`). */
function bridge(
  agents: readonly LocalAgent[],
  answer: LocalRunAnswer = { ok: true },
  { briefs = false }: { briefs?: boolean } = {},
) {
  const heard = new Set<(run: LocalRun) => void>();
  const held = {
    agents: [...agents],
    runs: [] as LocalRunInput[],
    briefs: [] as LocalRunInput[],
    keys: [] as LocalKeyInput[],
    stops: 0,
    /** What the agent said since it was asked. */
    tell: (moments: LocalRunMoment[], running = true) =>
      act(() => {
        for (const listener of heard)
          listener({
            boardId: BOARD,
            agent: "claude-code",
            running,
            startedAt: "2026-12-28T00:00:00.000Z",
            moments: [{ kind: "asked", words: "" }, ...moments],
          });
      }),
  };
  const made: LocalAgentsBridge = {
    agents: async () => [...held.agents],
    keepKey: async (input) => {
      held.keys.push(input);
      held.agents.push({ id: input.id, state: "ready", plan: null });
      return true;
    },
    ...(briefs
      ? {
          brief: async (input) => {
            held.briefs.push(input);
            return answer;
          },
        }
      : {}),
    run: async (input) => {
      held.runs.push(input);
      return answer;
    },
    stop: async () => {
      held.stops++;
    },
    runOf: async () => null,
    onRun: (listener) => {
      heard.add(listener);
      return () => void heard.delete(listener);
    },
  };
  Reflect.set(window, LOCAL_AGENTS_BRIDGE, made);
  return held;
}
afterEach(() => {
  Reflect.deleteProperty(window, LOCAL_AGENTS_BRIDGE);
});

function render({
  start = START,
  inApp = true,
  hostedMark = null,
  system = "mac",
  library = [CHAIR],
}: {
  start?: StartDTO;
  inApp?: boolean;
  hostedMark?: ReactNode;
  system?: System;
  library?: LibraryPicture[];
} = {}) {
  const calls = installApi({
    "PATCH /api/v1/start": ({ body }) => ({
      data: success({ ...start, ...(body as Partial<StartDTO>) }),
    }),
    "DELETE /api/v1/start": () => ({ data: null }),
  });
  const rendered = renderWithProviders(
    <Start
      start={start}
      inApp={inApp}
      hostedMark={hostedMark}
      system={system}
      library={library}
      fieldMarks={null}
      agentMarks={{ "claude-code": null, codex: null, "anthropic-key": null, "openai-key": null }}
      connect={<p>the address to paste</p>}
      signIn={{ "claude-code": <code>claude login</code>, codex: <code>codex login</code> }}
      packages={{ arm64: "/arm64.dmg", x64: "/x64.dmg" }}
    />,
    { queryClient: signedInCache() },
  );
  return { ...rendered, calls };
}

const button = (name: string) => screen.findByRole("button", { name });

it("STA-17, STA-21: the first agent ready is chosen, and draws with everything that was picked", async () => {
  const held = bridge([CODEX_OUT, CLAUDE]);
  const { calls } = render();
  expect(
    await screen.findByText(t("start.agent.withPlan", { plan: "Max" }), { exact: false }),
  ).not.toBeNull();
  await userEvent.click(await button(t("start.agent.draw")));
  await waitFor(() => expect(calls.map(({ route }) => route)).toContain("DELETE /api/v1/start"));
  const [run] = held.runs;
  expect(held.runs).toHaveLength(1);
  expect(run).toMatchObject({
    agent: "claude-code",
    organizationId: ORGANIZATION,
    boardId: BOARD,
    links: ["https://example.com/chairs"],
  });
  expect(run?.words).toContain("A page for a wooden chair");
  expect(run?.words).toContain("the giant title, the green");
});

it("STA-27: the agent says what it understood and asks, then draws with what was answered", async () => {
  const held = bridge([CLAUDE], { ok: true }, { briefs: true });
  const { calls } = render({
    start: { ...START, words: "A new version of my site shop.example.com" },
  });
  await userEvent.click(await button(t("start.agent.draw")));
  expect(
    await screen.findByRole("heading", {
      name: t("start.brief.readingSite", { site: "example.com", count: 1 }),
    }),
  ).not.toBeNull();
  expect(held.briefs[0]).toMatchObject({
    boardId: BOARD,
    links: ["https://example.com/chairs", "https://shop.example.com/"],
  });
  expect(held.runs).toHaveLength(0);
  held.tell([
    { kind: "said", text: "Let me look." },
    {
      kind: "wondered",
      understood: "A calmer shop.",
      questions: [
        { ask: "Who is it for?", answers: ["Architects", "Families"] },
        { ask: "What comes first?", answers: ["The chair", "The price"] },
      ],
    },
    { kind: "ended", fault: null },
  ]);
  expect(await screen.findByRole("heading", { name: "A calmer shop." })).not.toBeNull();
  await userEvent.click(await button("Architects"));
  await userEvent.type(
    screen.getByRole("textbox", { name: t("start.brief.more") }),
    "Keep the logo",
  );
  await userEvent.click(await button(t("start.agent.draw")));
  await waitFor(() => expect(calls.map(({ route }) => route)).toContain("DELETE /api/v1/start"));
  expect(held.runs).toHaveLength(1);
  expect(held.runs[0]?.words).toContain("shop.example.com");
  expect(held.runs[0]?.words).toEndWith("- Who is it for? Architects\n\nThey add: Keep the logo");
});

it("STA-27: with nothing to ask, it draws once and at once", async () => {
  const held = bridge([CLAUDE], { ok: true }, { briefs: true });
  render();
  await userEvent.click(await button(t("start.agent.draw")));
  await screen.findByRole("heading", { name: /example\.com/ });
  held.tell([{ kind: "wondered", understood: "A chair, alone.", questions: [] }]);
  await waitFor(() => expect(held.runs).toHaveLength(1));
  held.tell([{ kind: "wondered", understood: "A chair, alone.", questions: [] }]);
  await waitFor(() => expect(held.stops).toBe(1));
  expect(held.runs).toHaveLength(1);
});

it("STA-27: what stops it is said, and it may be told to draw all the same", async () => {
  const held = bridge([CLAUDE], { ok: true }, { briefs: true });
  render();
  await userEvent.click(await button(t("start.agent.draw")));
  await screen.findByRole("heading", { name: /example\.com/ });
  held.tell([{ kind: "ended", fault: "offline" }], false);
  expect((await screen.findByRole("alert")).textContent).toBe(t("start.agent.faults.offline"));
  await userEvent.click(await button(t("start.brief.now")));
  await waitFor(() => expect(held.runs).toHaveLength(1));
});

it("STA-18: an agent signed out says so, with its command, and cannot draw", async () => {
  bridge([CODEX_OUT]);
  render();
  expect(await screen.findByText("codex login")).not.toBeNull();
  expect(screen.queryByRole("button", { name: t("start.agent.draw") })).toBeNull();
});

it("STA-19: with none, says where to get one and looks again when the window is back", async () => {
  const held = bridge([]);
  render();
  expect(await screen.findByRole("heading", { name: t("start.agent.noneTitle") })).not.toBeNull();
  expect(screen.getAllByRole("link").length).toBeGreaterThan(1);
  held.agents.push(CLAUDE);
  window.dispatchEvent(new Event("focus"));
  expect(await button(t("start.agent.draw"))).not.toBeNull();
});

it("STA-20: a key goes to the machine alone, never to a server of ours", async () => {
  const held = bridge([]);
  const { calls } = render();
  await userEvent.click(await button(t("start.agent.useKey")));
  await userEvent.type(await screen.findByLabelText(t("start.agent.key")), "sk-not-a-real-key");
  await userEvent.click(await button(t("start.agent.keepKey")));
  expect(await button(t("start.agent.draw"))).not.toBeNull();
  expect(held.keys).toEqual([{ id: "anthropic-key", key: "sk-not-a-real-key" }]);
  expect(JSON.stringify(calls)).not.toContain("sk-not-a-real-key");
});

it("a run refused is said in place, and the start goes on", async () => {
  bridge([CLAUDE], { ok: false, fault: "limit" });
  const { calls } = render();
  await userEvent.click(await button(t("start.agent.draw")));
  expect((await screen.findByRole("alert")).textContent).toBe(t("start.agent.faults.limit"));
  expect(calls.some(({ route }) => route === "DELETE /api/v1/start")).toBe(false);
});

it("an app without the bridge is told to update", async () => {
  render();
  expect(await screen.findByRole("heading", { name: t("start.agent.oldTitle") })).not.toBeNull();
  expect(screen.getByRole("link", { name: t("start.agent.update") }).getAttribute("href")).toBe(
    "/arm64.dmg",
  );
});

it("STA-10, STA-12: a Mac is offered the app for its processor, then to open it", async () => {
  render({ inApp: false });
  expect(screen.getByRole("link", { name: t("start.app.intel") }).getAttribute("href")).toBe(
    "/x64.dmg",
  );
  await userEvent.click(screen.getByRole("link", { name: t("start.app.download") }));
  const open = await screen.findByRole("link", { name: t("start.app.open") });
  expect(open.getAttribute("href")).toMatch(/^[a-z.-]+:\/\/.*start/);
});

it("STA-11, STA-13, STA-16: elsewhere the browser comes first, and opening the board ends the start", async () => {
  const { calls } = render({ inApp: false, system: "windows" });
  expect(screen.queryByRole("link", { name: t("start.app.download") })).toBeNull();
  await userEvent.click(await button(t("start.app.link")));
  expect(await screen.findByText("the address to paste")).not.toBeNull();
  // Then what to tell it, theirs word for word.
  expect(screen.getByText(/A page for a wooden chair/).textContent).toContain(
    "Ask me what you miss before you draw.",
  );
  await userEvent.click(await button(t("start.connect.open")));
  await waitFor(() => expect(calls.map(({ route }) => route)).toContain("DELETE /api/v1/start"));
});

it("STA-05: a press attaches a picture whole, and another takes it back; the words stay as written", async () => {
  const { calls } = render({ start: { ...START, step: "references", references: [] } });
  await userEvent.click(await button(CHAIR.title));
  await waitFor(() =>
    expect(calls.at(-1)?.body).toMatchObject({
      references: [{ kind: "library", picture: "chair", keep: ["title", "green"] }],
    }),
  );
  const words = screen.getByRole("textbox", { name: t("start.references.words") });
  expect((words as HTMLTextAreaElement).value).toBe(START.words);
  const attached = screen.getByRole("list", { name: t("common.references.attached") });
  expect(within(attached).getByRole("img", { name: CHAIR.title })).not.toBeNull();
  await userEvent.click(screen.getByRole("button", { name: CHAIR.title, pressed: true }));
  const saved = () => calls.filter(({ route }) => route === "PATCH /api/v1/start").at(-1)?.body;
  await waitFor(() => expect(saved()).toMatchObject({ references: [] }));
});

it("STA-06, STA-08: without a wall, a link is taken, only https, and Skip goes on", async () => {
  const { calls } = render({
    start: { ...START, step: "references", references: [] },
    library: [],
    inApp: false,
  });
  expect(screen.getByText(t("start.references.noWall"))).not.toBeNull();
  await userEvent.click(await button(t("start.references.pasteLink")));
  const link = await screen.findByLabelText(t("start.references.link"));
  await userEvent.type(link, "http://example.com");
  await userEvent.click(await button(t("start.references.linkAdd")));
  expect(await screen.findByText(t("start.references.linkRefused"))).not.toBeNull();
  expect(calls).toHaveLength(0);
  await userEvent.clear(link);
  await userEvent.type(link, "https://example.com/a");
  await userEvent.click(await button(t("start.references.linkAdd")));
  await waitFor(() =>
    expect(calls.at(-1)?.body).toMatchObject({
      references: [{ kind: "link", url: "https://example.com/a" }],
    }),
  );
  await userEvent.click(await button(t("start.references.next")));
  expect(await screen.findByRole("heading", { name: t("start.app.macTitle") })).not.toBeNull();
  expect(calls.at(-1)?.body).toMatchObject({ step: "app" });
});
