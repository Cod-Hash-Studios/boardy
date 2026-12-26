import { beforeEach, expect, it } from "bun:test";
import type { ApiErrorCode } from "@app/data/api-client";
import type { SendThingsInput } from "@app/types/modules/boards/inputs";
import { act, screen, waitFor } from "@testing-library/react";
import { wireFacet } from "@/modules/boards/api-page-store";
import type { Placed } from "@/modules/boards/canvas/sending";
import type { PageSteps, SentStep } from "@/modules/boards/components/element-steps";
import { stepsOf } from "@/modules/boards/components/element-steps";
import { useSentThings } from "@/modules/boards/components/use-sent-things";
import { clearHistories, historyOf } from "@/modules/boards/engine/history";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import type { PageNode } from "@/modules/boards/engine/page-store";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const says = (key: string, values?: Record<string, string>) => t(`boards.board.${key}`, values);
const BOARD = "00000000-0000-4000-8000-0000000000d1";
const HERE = "00000000-0000-4000-8000-0000000000e1";
const THERE = { id: "00000000-0000-4000-8000-0000000000e2", name: "Archive" };
const SECTION = "00000000-0000-4000-8000-0000000000f1";
const HOLDER = "00000000-0000-4000-8000-0000000000f2";
const START = "00000000-0000-4000-8000-0000000000f3";

const section = (place: Partial<PageNode> = {}): PageNode => ({
  ...{ id: SECTION, kind: "section", depth: 1, name: "Accueil", object: null },
  ...{ parentId: HOLDER, x: 40, y: 60, w: 500, h: 400, ...place },
});
const placed: Placed = { id: SECTION, parentId: HOLDER, x: 40, y: 60 };

type Sent = ReturnType<typeof useSentThings>;
type Board = Parameters<typeof useSentThings>[0];
type Host = Parameters<typeof useSentThings>[1];

function Harness(props: { board: Board; host: Host; onHook: (sent: Sent) => void }) {
  props.onHook(useSentThings(props.board, props.host));
  return null;
}

beforeEach(clearHistories);

/** The page shown, and what the API answers: a refusal's code, or the revision things land at. */
function render(answers: (ApiErrorCode | number)[], { holds = [section()] } = {}) {
  const page = (nodes: readonly PageNode[]) =>
    new MemoryPageStore({
      pageId: HERE,
      revision: 1,
      nodes: new Map(nodes.map((node) => [node.id, node])),
      screens: new Map(),
    });
  let shown = page(holds);
  const listeners = new Set<() => void>();
  /** The page read again, once things came or left. */
  const read = (nodes: readonly PageNode[]) => {
    shown = page(nodes);
    for (const tell of listeners) tell();
  };
  const calls = installApi({
    "POST /api/v1/pages/{id}/sent-things": (call) => {
      const answer = answers.shift() ?? "INTERNAL_ERROR";
      if (typeof answer === "string")
        return { error: { status: 409, code: answer, message: "refused" } };
      const { toPageId, things } = call.body as SendThingsInput;
      const came = things.map(({ parentId = null, x, y }) => section({ parentId, x, y }));
      read(toPageId === HERE ? came : []);
      const sizes = { sections: 1, drawings: 0, screens: 3 };
      return { data: success({ revision: 7, landedRevision: answer, ...sizes, started: START }) };
    },
  });
  const selected: (readonly string[])[] = [];
  const opened: string[] = [];
  const flushed: string[] = [];
  for (const id of [HERE, THERE.id])
    historyOf(BOARD, id, wireFacet).flush = async () => {
      flushed.push(id);
      return true;
    };
  const steps: PageSteps = stepsOf(historyOf(BOARD, HERE, wireFacet));
  const engine = {
    page: {
      read: () => shown.read(),
      subscribe: (tell: () => void) => {
        listeners.add(tell);
        return () => listeners.delete(tell);
      },
    },
    going: () => [placed],
    select: (ids: readonly string[]) => selected.push(ids),
  };
  let hook = {} as Sent;
  renderWithProviders(
    <Harness
      board={{ id: BOARD, page: { id: HERE } } as Board}
      host={{ steps, engine, openPage: (id) => opened.push(id) }}
      onHook={(sent) => {
        hook = sent;
      }}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  const door = { undo: async () => {}, redo: async () => {} };
  const take = (step: unknown) => hook.takeBack(step as SentStep);
  return {
    calls,
    read,
    steps,
    selected,
    opened,
    flushed,
    toPage: () => act(async () => hook.toPage([SECTION], THERE)),
    land: (sending: Parameters<typeof hook.land>[0]) => act(async () => hook.land(sending)),
    undo: () => act(() => steps.undo(door, take)),
    redo: () => act(() => steps.redo(door, take)),
    asked: () =>
      calls.map((call) => ({ on: call.path.split("/")[4], ...(call.body as SendThingsInput) })),
  };
}

it("BRD-72: goes to the page chosen where it stands, comes back by an undo, and goes again", async () => {
  const w = render([12, 9, 15]);
  await w.toPage();
  await waitFor(() => expect(w.steps.canUndo).toBe(true));
  // What was drawn of both pages was written first.
  expect(w.flushed).toEqual([HERE, THERE.id]);
  const there = { ...placed, parentId: null };
  expect(w.asked()).toEqual([{ on: HERE, toPageId: THERE.id, things: [there] }]);
  const open = await screen.findByRole("button", { name: says("sent.open") });
  expect(await screen.findByText(says("sent.done", { page: THERE.name }), asWritten)).toBeDefined();
  act(() => open.click());
  expect(w.opened).toEqual([THERE.id]);
  await w.undo();
  // The page it is on is not shown: what another placed since is the server's to tell.
  expect(w.asked()[1]).toEqual({
    on: THERE.id,
    toPageId: HERE,
    things: [placed],
    base: 12,
    starts: START,
  });
  expect([w.steps.canUndo, w.steps.canRedo]).toEqual([false, true]);
  await w.redo();
  expect(w.asked()[2]).toMatchObject({ on: HERE, toPageId: THERE.id, things: [there] });
  expect(w.steps.canUndo).toBe(true);
});

it("BRD-72: what another person placed since stays, and is said", async () => {
  const w = render([12, "THINGS_CHANGED"]);
  await w.toPage();
  await waitFor(() => expect(w.steps.canUndo).toBe(true));
  await w.undo();
  expect(await screen.findByText(says("undoSkipped.sent"), asWritten)).toBeDefined();
  expect([w.steps.canUndo, w.steps.canRedo]).toEqual([false, false]);
});

it("BRD-72: what is pasted here is selected, and goes back unless it moved since", async () => {
  const w = render([12, 13], { holds: [] });
  const are = [{ id: SECTION, parentId: null, x: 900, y: 900 }];
  const sending = { from: THERE.id, were: [placed], are };
  // Pasted twice before it landed: once.
  await w.land(sending);
  await w.land(sending);
  await waitFor(() => expect(w.selected).toEqual([[SECTION]]));
  expect(w.asked()).toEqual([{ on: THERE.id, toPageId: HERE, things: are }]);
  w.read([section({ parentId: null, x: 950, y: 900 })]);
  await w.undo();
  expect(w.asked()).toHaveLength(1);
  expect(await screen.findByText(says("undoSkipped.sent"), asWritten)).toBeDefined();
});

it("BRD-72: what was cut and has left its page since is said gone", async () => {
  const w = render(["NODE_NOT_FOUND"], { holds: [] });
  await w.land({ from: THERE.id, were: [placed], are: [placed] });
  expect(await screen.findByText(says("sent.cutGone"), asWritten)).toBeDefined();
  expect(w.steps.canUndo).toBe(false);
});

it("BRD-72: nothing leaves while what was drawn of its page could not be written", async () => {
  const w = render([12]);
  historyOf(BOARD, HERE, wireFacet).flush = async () => false;
  await w.toPage();
  await waitFor(() => expect(w.steps.isBusy).toBe(false));
  expect(w.asked()).toEqual([]);
  expect(w.steps.canUndo).toBe(false);
});
