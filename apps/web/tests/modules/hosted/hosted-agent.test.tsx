import { expect, it, spyOn } from "bun:test";
import type { StreamEventOf } from "@app/types";
import type { LocalRun, LocalRunMoment } from "@app/types/modules/agents/local";
import type { HostedAgentDTO } from "@app/types/modules/hosted/dto";
import type { StartDTO } from "@app/types/modules/start/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HostedAgents } from "@/components/hosted-agents";
import { bridgeOf, useLocalRun } from "@/lib/local-agents";
import { HostedAgent } from "@/modules/hosted/components/hosted-agent";
import { PlugAgent } from "@/modules/hosted/components/plug-agent";
import { Start } from "@/modules/start/components/start";
import { type ApiAnswers, eventStream, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

/** The person's own agent on a machine of ours, reached from the browser (HST). */

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const ADDRESS = "https://claude.ai/oauth/authorize?z-1";
const STREAM = "POST /api/v1/boards/{id}/hosted-run";
const START: StartDTO = {
  step: "app",
  words: "A page for a wooden chair",
  references: [],
  organizationId: ORGANIZATION_A,
  board: { id: BOARD, name: "Wooden chair" },
};

const runWith = (moments: LocalRunMoment[], running: boolean): StreamEventOf<typeof STREAM> => ({
  type: "run",
  run: {
    boardId: BOARD,
    agent: "claude-code",
    running,
    startedAt: "2026-12-28T00:00:00.000Z",
    moments: [{ kind: "asked", words: "Draw" }, ...moments] as never,
  },
});

/** The API as it answers one person, their page of the provider's opened and seen. */
function api(agent: HostedAgentDTO, over: ApiAnswers = {}) {
  let held = agent;
  const opened: string[] = [];
  const page = {
    opener: window as Window | null,
    closed: false,
    close: () => {
      page.closed = true;
    },
    location: { replace: (address: string) => void opened.push(address) },
  };
  const open = spyOn(window, "open").mockImplementation(() => page as unknown as Window);
  const calls = installApi({
    "GET /api/v1/hosted-agent": () => ({ data: success(held) }),
    "POST /api/v1/hosted-agent/sign-in": () => ({ data: success({ address: ADDRESS }) }),
    "POST /api/v1/hosted-agent/sign-in/code": () => {
      held = { state: "ready", plan: "max" };
      return { data: success(held) };
    },
    "DELETE /api/v1/hosted-agent": () => {
      held = { state: "signed-out", plan: null };
      return { data: null };
    },
    "POST /api/v1/hosted-agent/runs": () => ({ data: success({ ok: true as const }) }),
    [STREAM]: () => ({ stream: eventStream(STREAM, [{ type: "run", run: null }]) }),
    "PATCH /api/v1/start": ({ body }) => ({
      data: success({ ...START, ...(body as Partial<StartDTO>) }),
    }),
    "DELETE /api/v1/start": () => ({ data: null }),
    ...over,
  });
  return { calls, opened, page, open };
}
const OUT: HostedAgentDTO = { state: "signed-out", plan: null };
const IN: HostedAgentDTO = { state: "ready", plan: "max" };

const button = (name: string) => screen.findByRole("button", { name });
const start = (from: StartDTO = START) =>
  renderWithProviders(
    <>
      <HostedAgents />
      <Start
        start={from}
        inApp={false}
        hostedMark={<i />}
        system="mac"
        library={[]}
        fieldMarks={null}
        agentMarks={{ "claude-code": null, codex: null, "anthropic-key": null, "openai-key": null }}
        connect={<p>the address to paste</p>}
        signIn={{ "claude-code": <PlugAgent />, codex: null }}
        packages={{ arm64: "/arm64.dmg", x64: "/x64.dmg" }}
      />
    </>,
    { queryClient: signedInCache() },
  );

it("HST-01, HST-04: from the start, the browser's way plugs the agent in, then it asks and draws", async () => {
  const brief = runWith(
    [
      {
        kind: "wondered",
        understood: "A chair, alone.",
        questions: [{ ask: "Who for?", answers: ["Architects"] }],
      },
      { kind: "ended", fault: null },
    ],
    false,
  );
  const { calls, opened, page } = api(OUT, {
    [STREAM]: () => ({ stream: eventStream(STREAM, [brief]) }),
  });
  start();
  await userEvent.click(await button(t("hosted.open")));
  const code = await screen.findByRole("textbox", { name: t("hosted.code") });
  expect(opened).toEqual([ADDRESS]);
  expect(page.opener).toBeNull();
  await userEvent.type(code, "good#1{Enter}");
  expect(await screen.findByText(t("start.agent.hosted.withPlan", { plan: "Max" }))).not.toBeNull();
  // A key belongs to the person's own machine: none is asked for here.
  expect(screen.queryByRole("button", { name: t("start.agent.useKey") })).toBeNull();
  await userEvent.click(await button(t("start.agent.draw")));
  await userEvent.click(await button("Architects"));
  await userEvent.click(await button(t("start.agent.draw")));
  await waitFor(() => expect(calls.map(({ route }) => route)).toContain("DELETE /api/v1/start"));
  const runs = calls.filter(({ route }) => route === "POST /api/v1/hosted-agent/runs");
  expect(runs.map(({ body }) => body)).toEqual([
    expect.objectContaining({ boardId: BOARD, organizationId: ORGANIZATION_A, brief: true }),
    expect.objectContaining({ boardId: BOARD, words: expect.stringContaining("Architects") }),
  ]);
  expect(runs[1]?.body).not.toHaveProperty("agent");
});

it("HST-04: plugged in already, the references lead straight to its questions", async () => {
  const { calls } = api(IN, {
    [STREAM]: () => ({
      stream: eventStream(STREAM, [
        runWith(
          [
            { kind: "wondered", understood: "A chair, alone.", questions: [] },
            { kind: "ended", fault: null },
          ],
          false,
        ),
      ]),
    }),
  });
  start({ ...START, step: "references" });
  await userEvent.click(await button(t("start.references.skip")));
  await waitFor(() => expect(calls.map(({ route }) => route)).toContain("DELETE /api/v1/start"));
  // Neither the app to download nor who draws was asked.
  expect(calls.find(({ route }) => route === "PATCH /api/v1/start")?.body).toMatchObject({
    step: "agent",
  });
  expect(screen.queryByText(t("start.app.macTitle"))).toBeNull();
});

it("HST-04: another agent is still linked by its address", async () => {
  api(OUT);
  start();
  await userEvent.click(await button(t("start.agent.another")));
  expect(await screen.findByText("the address to paste")).not.toBeNull();
});

it("HST-03: a code refused says so and begins again; half a code waits for the rest", async () => {
  const refuse = (code: "HOSTED_CODE_REFUSED" | "HOSTED_CODE_INCOMPLETE") => ({
    error: { message: "no", code, status: 400 },
  });
  let next = refuse("HOSTED_CODE_INCOMPLETE");
  api(OUT, { "POST /api/v1/hosted-agent/sign-in/code": () => next });
  renderWithProviders(
    <>
      <HostedAgents />
      <PlugAgent />
    </>,
    { queryClient: signedInCache() },
  );
  await waitFor(() => expect(bridgeOf()).not.toBeNull());
  await userEvent.click(await button(t("hosted.open")));
  const code = await screen.findByRole("textbox", { name: t("hosted.code") });
  await userEvent.type(code, "half{Enter}");
  expect((await screen.findByRole("alert")).textContent).toBe(
    t("hosted.errors.HOSTED_CODE_INCOMPLETE"),
  );
  expect((code as HTMLInputElement).value).toBe("");
  next = refuse("HOSTED_CODE_REFUSED");
  await userEvent.type(code, "bad#1{Enter}");
  expect(await button(t("hosted.open"))).not.toBeNull();
  expect(screen.getByRole("alert").textContent).toBe(t("hosted.errors.HOSTED_CODE_REFUSED"));
});

it("HST-02: the other accounts it signs in with are offered too", async () => {
  const { calls } = api(OUT);
  renderWithProviders(
    <>
      <HostedAgents />
      <PlugAgent />
    </>,
    { queryClient: signedInCache() },
  );
  await waitFor(() => expect(bridgeOf()).not.toBeNull());
  await userEvent.click(await button(t("hosted.sso")));
  await screen.findByRole("textbox", { name: t("hosted.code") });
  expect(calls.find(({ route }) => route.endsWith("/sign-in"))?.body).toEqual({ way: "sso" });
});

it("HST-08: the settings say the plan, and unplug it once confirmed", async () => {
  api(IN);
  renderWithProviders(
    <>
      <HostedAgents />
      <HostedAgent />
    </>,
    { queryClient: signedInCache() },
  );
  expect(await screen.findByText(t("hosted.pluggedPlan", { plan: "Max" }))).not.toBeNull();
  await userEvent.click(await button(t("hosted.unplug.action")));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain(t("hosted.unplug.description"));
  await userEvent.click(
    (await screen.findAllByRole("button", { name: t("hosted.unplug.action") })).at(
      -1,
    ) as HTMLElement,
  );
  expect(await screen.findByText(t("hosted.out"))).not.toBeNull();
});

function Board({ heard }: { heard: (run: LocalRun | null) => void }) {
  heard(useLocalRun(BOARD));
  return null;
}
const board = () => {
  const seen: (LocalRun | null)[] = [];
  renderWithProviders(
    <>
      <HostedAgents />
      <Board heard={(run) => void seen.push(run)} />
    </>,
    { queryClient: signedInCache() },
  );
  return seen;
};

it("HST-07: a stream cut in the middle is opened again, and a machine that lost the run says so", async () => {
  let opened = 0;
  api(IN, {
    [STREAM]: () => {
      const events = opened++ < 2 ? [runWith([], true)] : [{ type: "run" as const, run: null }];
      return { stream: eventStream(STREAM, events) };
    },
  });
  const seen = board();
  await waitFor(() => expect(seen.at(-1)?.running).toBe(true));
  await waitFor(() =>
    expect(seen.at(-1)).toMatchObject({
      running: false,
      moments: [{ kind: "asked" }, { kind: "ended", fault: "unknown" }],
    }),
  );
});

it("HST-13: with nobody plugged in, a board opens no stream", async () => {
  const { calls } = api(OUT);
  const seen = board();
  await waitFor(() => expect(calls.length).toBeGreaterThan(0));
  await waitFor(() => expect(bridgeOf()).not.toBeNull());
  await bridgeOf()?.runOf(BOARD);
  expect(calls.map(({ route }) => route)).not.toContain(STREAM);
  expect(seen.at(-1)).toBeNull();
});
