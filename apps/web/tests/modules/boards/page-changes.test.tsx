import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { ShownOrganization } from "@app/data/hooks/shown-organization";
import {
  PAGE_CHANGES_DELAY_MS,
  type PageChange,
  usePageChanges,
} from "@app/data/modules/boards/hooks";
import type { PageDTO } from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { act, screen, waitFor } from "@testing-library/react";
import { ApiPageStore } from "@/modules/boards/api-page-store";
import type { PageChange as PageChangeOfEngine } from "@/modules/boards/engine/changes";
import { type ApiCall, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, ORGANIZATION_B, profile, signedInCache } from "../../helpers/fixtures";
import { renderWithProviders } from "../../helpers/render";

const BOARD = "00000000-0000-4000-8000-0000000000d1";
const PAGE = "00000000-0000-4000-8000-0000000000e1";
const NODE = "00000000-0000-4000-8000-0000000000f1";
const move = (x: number): PageChange => ({ op: "move", id: NODE, x, y: 0 });

let hook: ReturnType<typeof usePageChanges> | null = null;
/** What the store would answer as each change's base, and what each answer told it. */
let known = 0;
const events: string[] = [];

function Harness() {
  hook = usePageChanges(BOARD, PAGE, {
    withBase: (change) => ({ ...change, base: known }) as PageChange,
    onAnswered: (_batch, answer) => {
      events.push(`answered ${answer.revision}`);
      known = answer.revision;
    },
  });
  return <p>{`${hook.status} ${hook.refused}`}</p>;
}

/** What left, each change without the base the store gave it (asserted apart). */
const sent = (calls: readonly ApiCall[]) =>
  calls
    .filter((call) => call.route === "POST /api/v1/pages/{id}/changes")
    .map((call) =>
      (call.body as { changes: (PageChange & { base?: number })[] }).changes.map(
        ({ base: _base, ...change }) => change,
      ),
    );
const basesOf = (calls: readonly ApiCall[]) =>
  calls
    .filter((call) => call.route === "POST /api/v1/pages/{id}/changes")
    .map((call) => (call.body as { changes: { base?: number }[] }).changes.map((c) => c.base));

function render(answer: (n: number) => "ok" | "lost" | 400 | 401 | 503) {
  let n = 0;
  const calls = installApi({
    "POST /api/v1/pages/{id}/changes": () => {
      events.push("request");
      const outcome = answer(n++);
      if (outcome === "lost") throw new TypeError("Failed to fetch");
      if (outcome === "ok") return { data: success({ revision: n + 1, applied: 1, skipped: [] }) };
      return {
        error: {
          status: outcome,
          code:
            outcome === 400
              ? "NODE_PARENT_INVALID"
              : outcome === 401
                ? "UNAUTHORIZED"
                : "INTERNAL_ERROR",
          message: "refused",
        },
      };
    },
  });
  known = 0;
  events.length = 0;
  const view = renderWithProviders(<Harness />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
  // The canvas alone: the app about it stays, and hears the network.
  return Object.assign(calls, { leave: () => view.rerender(null) });
}

const state = () => screen.getByRole("paragraph").textContent;

it("BRD-10: a batch the server refuses is dropped for good, counted, and what follows goes on", async () => {
  const calls = render((n) => (n === 0 ? 400 : "ok"));
  act(() => hook?.push(move(1)));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 1"));
  act(() => hook?.push(move(2)));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 1"));
  // The refused batch was never sent again: the next one holds the new gesture alone.
  expect(sent(calls)).toEqual([[move(1)], [move(2)]]);
});

it("BRD-10: a batch lost to a 5xx is kept, the gestures after it wait, and Réessayer sends it as it was", async () => {
  const calls = render((n) => (n === 0 ? 503 : "ok"));
  act(() => hook?.push(move(1)));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("failed 0"));
  // A gesture made meanwhile waits behind the kept batch.
  act(() => hook?.push(move(2)));
  expect(sent(calls)).toHaveLength(1);
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 0"));
  expect(sent(calls)).toEqual([[move(1)], [move(1)], [move(2)]]);
  // Under the same idempotency key, so a lost answer never applies it twice.
  const keys = calls
    .filter((call) => call.route === "POST /api/v1/pages/{id}/changes")
    .map((call) => JSON.stringify(call.headers ?? {}));
  expect(keys[0]).toBe(keys[1]);
  expect(keys[1]).not.toBe(keys[2]);
});

it("BRD-10: a batch on its way is not sent again, whoever asks, and what waits behind it leaves once", async () => {
  const calls = render(() => "ok");
  await act(async () => {
    hook?.push(move(1));
    const first = hook?.send();
    hook?.push(move(2));
    await hook?.send();
    await first;
  });
  await waitFor(() => expect(state()).toBe("saved 0"));
  expect(sent(calls)).toEqual([[move(1)], [move(2)]]);
});

it("BRD-10: the network back while a batch is on its way sends it again once it is lost", async () => {
  const calls = render((n) => (n === 0 ? "lost" : "ok"));
  await act(async () => {
    hook?.push(move(1));
    const first = hook?.send();
    window.dispatchEvent(new Event("online"));
    await first;
  });
  await waitFor(() => expect(state()).toBe("saved 0"));
  expect(sent(calls)).toEqual([[move(1)], [move(1)]]);
});

/** `work` done with no network, which is back after it. */
async function withoutNetwork(work: () => Promise<void>) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  act(() => void window.dispatchEvent(new Event("offline")));
  try {
    await work();
  } finally {
    Reflect.deleteProperty(navigator, "onLine");
    act(() => void window.dispatchEvent(new Event("online")));
  }
}

it("BRD-10: a gesture made offline says so, and leaves once when the network is back", async () => {
  const calls = render((n) => (n === 0 ? "lost" : "ok"));
  await withoutNetwork(async () => {
    act(() => hook?.push(move(1)));
    act(() => void hook?.send());
    await waitFor(() => expect(state()).toBe("offline 0"));
  });
  await waitFor(() => expect(state()).toBe("saved 0"));
  // The try the network lost, then the one that lands: never two of them side by side.
  expect(sent(calls)).toEqual([[move(1)], [move(1)]]);
});

it("BRD-10: a gesture still waiting as the person goes to another organization lands on its own board", async () => {
  const calls = installApi({
    "POST /api/v1/pages/{id}/changes": () => ({
      data: success({ revision: 2, applied: 1, skipped: [] }),
    }),
  });
  const { rerender } = renderWithProviders(
    <ShownOrganization value={ORGANIZATION_B}>
      <Harness />
    </ShownOrganization>,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  act(() => hook?.push(move(1)));
  rerender(<ShownOrganization value={ORGANIZATION_A}>{null}</ShownOrganization>);
  await waitFor(() => expect(sent(calls)).toEqual([[move(1)]]));
  expect(calls.map((call) => call.organization)).toEqual([ORGANIZATION_B]);
});

for (const said of [false, true])
  it(`BRD-10: a gesture made offline leaves with the network, the canvas gone ${said ? "once it was said" : "at once"}`, async () => {
    let back = false;
    const landed: unknown[] = [];
    const calls = render(() => {
      if (back) landed.push("batch");
      return back ? "ok" : "lost";
    });
    await withoutNetwork(async () => {
      act(() => hook?.push(move(1)));
      if (said) {
        act(() => void hook?.send());
        await waitFor(() => expect(state()).toBe("offline 0"));
      }
      calls.leave();
      const tries = said ? 2 : 1;
      await waitFor(() => expect(sent(calls)).toHaveLength(tries));
      back = true;
    });
    await waitFor(() => expect(landed).toHaveLength(1));
    expect(sent(calls).at(-1)).toEqual([move(1)]);
  });

it("BRD-10: the canvas gone, a try lost as the network comes back is not the last", async () => {
  let isUp = false;
  const calls = render(() => (isUp ? "ok" : "lost"));
  await withoutNetwork(async () => {
    act(() => hook?.push(move(1)));
    calls.leave();
    await waitFor(() => expect(sent(calls)).toHaveLength(1));
  });
  await waitFor(() => expect(sent(calls)).toHaveLength(2));
  isUp = true;
  act(() => void window.dispatchEvent(new Event("online")));
  await waitFor(() => expect(sent(calls)).toEqual([[move(1)], [move(1)], [move(1)]]));
});

it("BRD-10: a gesture larger than a batch leaves whole, one batch behind the other", async () => {
  const calls = render(() => "ok");
  const moves = Array.from({ length: BOARD_LIMITS.changesPerBatch + 700 }, (_, at) => move(at));
  act(() => hook?.push(...moves));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 0"));
  for (const batch of sent(calls)) {
    expect(batch.length).toBeLessThanOrEqual(BOARD_LIMITS.changesPerBatch);
  }
  expect(sent(calls).flat()).toEqual(moves);
});

it("BRD-10: what waits leaves in requests the API takes, 64 KB at most, one line as long as can be in each", async () => {
  const calls = render(() => "ok");
  const line = (at: number): PageChange => ({
    op: "redraw",
    id: NODE,
    object: {
      kind: "draw",
      points: Array.from({ length: BOARD_LIMITS.drawPoints }, (_, i) => ({ x: i - 9999.5, y: at })),
      pressures: Array.from({ length: BOARD_LIMITS.drawPoints }, () => 0.55),
    },
  });
  // Lines drawn while the network was away, then a selection of all a page holds, moved.
  const changes = [...[1, 2, 3, 4].map(line), ...Array.from({ length: 900 }, (_, at) => move(at))];
  act(() => hook?.push(...changes));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 0"));
  expect(sent(calls).flat()).toEqual(changes);
  for (const { body } of calls) expect(JSON.stringify(body).length).toBeLessThan(65_536);
});

it("BRD-10: a 401 keeps its batch, as a timeout does: it proves no session gone", async () => {
  const calls = render((n) => (n === 0 ? 401 : "ok"));
  act(() => hook?.push(move(1)));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("failed 0"));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 0"));
  expect(sent(calls)).toEqual([[move(1)], [move(1)]]);
});

it("BRD-10: a gesture still waiting when the canvas leaves is sent, once", async () => {
  const calls = render(() => "ok");
  act(() => hook?.push(move(1)));
  calls.leave();
  await waitFor(() => expect(sent(calls)).toEqual([[move(1)]]));
  // Its timer went with it: nothing leaves a second time.
  await new Promise((resolve) => setTimeout(resolve, PAGE_CHANGES_DELAY_MS + 100));
  expect(sent(calls)).toHaveLength(1);
});

it("BRD-10: a batch kept after a 5xx is sent again when the canvas leaves", async () => {
  const calls = render((n) => (n === 0 ? 503 : "ok"));
  act(() => hook?.push(move(1)));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("failed 0"));
  calls.leave();
  await waitFor(() => expect(sent(calls)).toEqual([[move(1)], [move(1)]]));
});

const ZONE = "00000000-0000-4000-8000-0000000000f2";

it("a remove and a restore of one id, pending together: nothing sent", async () => {
  const calls = render(() => "ok");
  act(() => hook?.push({ op: "remove", id: ZONE }, move(1)));
  act(() => hook?.push({ op: "restore", id: ZONE }));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 0"));
  // The zone was never archived: restored first, the server would have found no entry.
  expect(sent(calls)).toEqual([[move(1)]]);
});

it("a restore whose remove is in flight waits for the next batch, sent once the remove committed", async () => {
  const calls = render(() => "ok");
  act(() => hook?.push({ op: "remove", id: ZONE }));
  const first = hook?.send();
  act(() => hook?.push({ op: "restore", id: ZONE }));
  await act(() => first);
  await waitFor(() => expect(state()).toBe("saved 0"));
  expect(sent(calls)).toEqual([[{ op: "remove", id: ZONE }], [{ op: "restore", id: ZONE }]]);
});

it("a pending remove with release plus a restore: nothing sent", async () => {
  const calls = render(() => "ok");
  // An undo of a drawn zone, then its redo, inside the batch's window.
  act(() => hook?.push({ op: "remove", id: ZONE, release: true }));
  act(() => hook?.push({ op: "restore", id: ZONE }));
  await act(() => hook?.send());
  expect(sent(calls)).toEqual([]);
});

it("BRD-29: bases are stamped as a batch leaves, not as a gesture is pushed", async () => {
  const calls = render(() => "ok");
  act(() => hook?.push(move(1)));
  known = 5;
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 0"));
  expect(basesOf(calls)).toEqual([[5]]);
});

it("BRD-29: the batch behind an answered one carries the bases its answer advanced", async () => {
  const calls = render(() => "ok");
  act(() => hook?.push(move(1)));
  const first = hook?.send();
  act(() => hook?.push(move(2)));
  await act(() => first);
  await waitFor(() => expect(state()).toBe("saved 0"));
  // The first answer's revision is 2: told the store before the second request left.
  expect(events).toEqual(["request", "answered 2", "request", "answered 3"]);
  expect(basesOf(calls)).toEqual([[0], [2]]);
});

it("BRD-29: a kept batch resent keeps its bases", async () => {
  const calls = render((n) => (n === 0 ? 503 : "ok"));
  act(() => hook?.push(move(1)));
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("failed 0"));
  known = 7;
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 0"));
  expect(basesOf(calls)).toEqual([[0], [0]]);
});

/**
 * The review's case, played through the store and the hook in their order: offline, my resize of a
 * section is kept and my delete of it queued; back online, the resize is answered first, and the
 * delete leaves with the bases that answer left: the section's place through the oldest of what it
 * holds, so another's move inside it since my read sets the delete aside.
 */
const SECTION_ID = "00000000-0000-4000-8000-0000000000f3";
const ZONE_ID = "00000000-0000-4000-8000-0000000000f4";
const HELD = "00000000-0000-4000-8000-0000000000f5";
const read: PageDTO = {
  id: PAGE,
  boardId: "00000000-0000-4000-8000-0000000000e9",
  name: "Page 1",
  position: 0,
  revision: 9,
  nodes: [
    {
      id: ZONE_ID,
      kind: "zone",
      parentId: null,
      depth: 0,
      name: "Z",
      x: 0,
      y: 0,
      w: 2000,
      h: 2000,
      object: null,
      color: null,
      revision: 1,
    },
    {
      id: SECTION_ID,
      kind: "section",
      parentId: ZONE_ID,
      depth: 1,
      name: "S",
      x: 100,
      y: 100,
      w: 800,
      h: 800,
      object: null,
      color: null,
      revision: 1,
    },
  ],
  screens: [
    {
      id: HELD,
      parentId: SECTION_ID,
      title: "N",
      x: 200,
      y: 200,
      w: 390,
      h: 844,
      url: "",
      imageUrl: null,
      imageW: null,
      imageAt: null,
      writtenAt: new Date(0).toISOString(),
      version: 1,
      writtenByAgent: false,
      drawnWarnings: [],
      faults: [],
      stillUrl: null,
    },
  ] as unknown as PageDTO["screens"],
  far: null,
};

describe("flush: what goes to another page leaves behind what was drawn (BRD-72)", () => {
  it("sends what waits at once, and answers once the last batch is written, the canvas gone or not", async () => {
    const calls = render(() => "ok");
    expect(await hook?.flush()).toBe(true);
    expect(calls).toHaveLength(0);
    let written: boolean | undefined;
    act(() => {
      hook?.push(move(1));
      void hook?.flush().then((is) => {
        written = is;
      });
      // Drawn while the first is on its way: it is waited for too.
      hook?.push(move(2));
    });
    calls.leave();
    await waitFor(() => expect(written).toBe(true));
    expect(sent(calls)).toEqual([[move(1)], [move(2)]]);
  });

  it("answers no while a batch is kept after a failure", async () => {
    render(() => 503);
    act(() => hook?.push(move(1)));
    let written: boolean | undefined;
    await act(async () => {
      written = await hook?.flush();
    });
    expect(written).toBe(false);
    expect(await hook?.flush()).toBe(false);
  });
});

let store: ApiPageStore | null = null;

function Wired() {
  const changes = usePageChanges(BOARD, PAGE, {
    withBase: (change) => store?.withBase(change) ?? change,
    onAnswered: (batch, answer) => store?.answered(batch, answer),
  });
  store ??= new ApiPageStore(read, changes.push);
  store.sender = changes.push;
  hook = changes;
  return <p>{`${changes.status} ${changes.refused}`}</p>;
}

it("review round 2: a resize kept, a delete queued, another's move inside: the delete leaves knowing the section through what it holds", async () => {
  let n = 0;
  const calls = installApi({
    "POST /api/v1/pages/{id}/changes": () => {
      n++;
      // Offline at first; then the resize answered at 11, the delete at 12.
      if (n === 1) return { error: { status: 503, code: "INTERNAL_ERROR", message: "offline" } };
      return { data: success({ revision: n === 2 ? 11 : 12, applied: 1, skipped: [] }) };
    },
  });
  store = null;
  renderWithProviders(<Wired />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
  act(() => {
    store?.apply([{ type: "node.resize", id: SECTION_ID, x: 100, y: 100, w: 1200, h: 1200 }]);
  });
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("failed 0"));
  act(() => {
    store?.apply([{ type: "node.remove", id: SECTION_ID }]);
  });
  await act(() => hook?.send());
  await waitFor(() => expect(state()).toBe("saved 0"));
  const bodies = calls
    .filter((call) => call.route === "POST /api/v1/pages/{id}/changes")
    .map(
      (call) => (call.body as { changes: { op: string; id?: string; base?: unknown }[] }).changes,
    );
  expect(bodies.map((changes) => changes.map((change) => [change.op, change.base]))).toEqual([
    [["resize", 9]],
    [["resize", 9]],
    // The section's place seen at 11, the screen it holds only at the read: 9.
    [["remove", { place: 9, look: 9 }]],
  ]);
});

/**
 * Review round 2's cost, accepted: a container's delete knows its place through the last read
 * drawn, so my own redo of a delete before a read is set aside, said as mine, and a second delete
 * once the page is read again applies. The stand-in server judges as the batch does.
 */
it("an undo then a redo of a zone's delete before a read: the redo set aside, a second delete after the read applies", async () => {
  let revision = 9;
  let stamp = 0;
  const calls = installApi({
    "POST /api/v1/pages/{id}/changes": ({ body }) => {
      revision++;
      const skipped: { id: string; reason: "changed"; facet: "place" }[] = [];
      for (const change of (body as { changes: { op: string; id: string; base?: unknown }[] })
        .changes) {
        const base = change.base as { place: number } | undefined;
        if (change.op === "remove" && base && stamp > base.place)
          skipped.push({ id: change.id, reason: "changed", facet: "place" });
        // A restore stamps the zone with its revision.
        else if (change.op === "restore") stamp = revision;
      }
      return { data: success({ revision, applied: 1 - skipped.length, skipped }) };
    },
  });
  store = null;
  renderWithProviders(<Wired />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
  const answers = () =>
    calls
      .filter((call) => call.route === "POST /api/v1/pages/{id}/changes")
      .map(
        (call) => (call.body as { changes: { op: string; id?: string; base?: unknown }[] }).changes,
      );
  // The zone as the page held it, which the undo puts back.
  // Set by the render above: the narrowing of `store = null` does not hold past it.
  const before = (store as ApiPageStore | null)?.read();
  const nodes = [...(before?.nodes.values() ?? [])];
  const screens = [...(before?.screens.values() ?? [])];
  const steps: PageChangeOfEngine[] = [
    { type: "node.remove", id: ZONE_ID },
    { type: "node.restore", id: ZONE_ID, nodes, screens },
    { type: "node.remove", id: ZONE_ID },
  ];
  for (const change of steps) {
    act(() => {
      store?.apply([change]);
    });
    await act(() => hook?.send());
  }
  await waitFor(() => expect(answers()).toHaveLength(3));
  // The redo: its base the read's (9), the restore's stamp 11: set aside, said as my own delete.
  expect(answers()[2]).toEqual([{ op: "remove", id: ZONE_ID, base: { place: 9, look: 9 } }]);
  expect(hook?.last?.skipped).toEqual([
    { id: ZONE_ID, reason: "changed" as const, facet: "place" as const },
  ]);
  // The page read again, the zone back on it: a second delete applies.
  act(() => store?.receive({ ...read, revision: 12 }));
  act(() => {
    store?.apply([{ type: "node.remove", id: ZONE_ID }]);
  });
  await act(() => hook?.send());
  await waitFor(() => expect(answers()).toHaveLength(4));
  expect(answers()[3]).toEqual([{ op: "remove", id: ZONE_ID, base: { place: 12, look: 12 } }]);
  expect(hook?.last?.skipped).toEqual([]);
});

/** The tab closed or reloaded: whether the browser is asked to hold it. */
const asksToStay = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe("BRD-10: the tab closed", () => {
  // Neither Bun's nor the DOM's `Request` has it; every browser of ours does.
  beforeAll(() => {
    Object.defineProperty(Request.prototype, "keepalive", { value: false, configurable: true });
  });
  afterAll(() => {
    Reflect.deleteProperty(Request.prototype, "keepalive");
  });

  it("with nothing left to send, nothing is asked", async () => {
    render(() => "ok");
    expect(asksToStay()).toBe(false);
    act(() => hook?.push(move(1)));
    await act(() => hook?.send());
    await waitFor(() => expect(state()).toBe("saved 0"));
    expect(asksToStay()).toBe(false);
  });

  it("right after a gesture, its batch leaves at once, outliving the page, and nothing is asked", async () => {
    const calls = render(() => "ok");
    act(() => hook?.push(move(1)));
    let asked = true;
    await act(async () => {
      asked = asksToStay();
    });
    expect(asked).toBe(false);
    // Already gone, not after the pause.
    expect(sent(calls)).toEqual([[move(1)]]);
    await waitFor(() => expect(state()).toBe("saved 0"));
    expect(calls.map((call) => call.keepalive)).toEqual([true]);
  });

  it("with a batch kept after a failure, or gestures behind one in flight, the browser asks", async () => {
    render((n) => (n === 0 ? 503 : "ok"));
    act(() => hook?.push(move(1)));
    await act(() => hook?.send());
    await waitFor(() => expect(state()).toBe("failed 0"));
    expect(asksToStay()).toBe(true);
    let behind = false;
    await act(async () => {
      const sending = hook?.send();
      hook?.push(move(2));
      behind = asksToStay();
      await sending;
    });
    expect(behind).toBe(true);
    await waitFor(() => expect(state()).toBe("saved 0"));
    expect(asksToStay()).toBe(false);
  });

  it("with a batch too large to outlive the page, the browser asks", async () => {
    render(() => "ok");
    act(() => hook?.push(...Array.from({ length: 1000 }, (_, n) => move(n))));
    let asked = false;
    act(() => {
      asked = asksToStay();
    });
    expect(asked).toBe(true);
    await waitFor(() => expect(state()).toBe("saved 0"));
  });
});
