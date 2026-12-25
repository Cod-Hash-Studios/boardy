import { afterEach, describe, expect, it } from "bun:test";
import { type RealtimeEvent, realtimeEventSchema } from "@app/types";
import {
  focusManager,
  InfiniteQueryObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { ApiRequestError } from "../src/api-client";
import { staleAfterChange, staleInOrganization } from "../src/hooks/keys";
import { aiKeys } from "../src/modules/ai/keys";
import { auditKeys } from "../src/modules/audit/keys";
import { boardKeys } from "../src/modules/boards/keys";
import { commentsKeys } from "../src/modules/comments/keys";
import { designKeys } from "../src/modules/design/keys";
import { organizationsKeys } from "../src/modules/organizations/keys";
import { proposalsKeys } from "../src/modules/proposals/keys";
import {
  invalidateKeepingReads,
  REALTIME_MAX_WAIT_MS,
  runRealtime,
  whileFocused,
} from "../src/modules/realtime/hooks";
import { screenKeys } from "../src/modules/screens/keys";
import { versionsKeys } from "../src/modules/versions/keys";

const ORG = "11111111-1111-4111-8111-111111111111";

/** Seeded, so the drawn waits are the same on every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

type Turn = { events: RealtimeEvent[]; ends?: ApiRequestError | "hang"; livedMs?: number };

interface Run {
  invalidated: string[][];
  waits: number[];
  opened: number;
}

/** One stream per turn. The clock moves by `livedMs` while it streams and every wait returns at once. */
async function run(turns: Turn[], extra: { heartbeatMs?: number } = {}): Promise<Run> {
  const result: Run = { invalidated: [], waits: [], opened: 0 };
  const stop = new AbortController();
  let clock = 0;
  await runRealtime(
    {
      organizationId: ORG,
      random: seeded(7),
      now: () => clock,
      gatherMs: 1,
      heartbeatMs: extra.heartbeatMs ?? 1000,
      invalidate: (key) => result.invalidated.push(key as string[]),
      onWait: (ms) => result.waits.push(ms),
      wait: async () => {
        if (result.opened >= turns.length) stop.abort();
      },
      open: (signal) => {
        const turn = turns[result.opened++] ?? { events: [] };
        return (async function* () {
          for (const event of turn.events) {
            yield event;
            if (event.type === "ready") clock += turn.livedMs ?? 0;
          }
          if (turn.ends === "hang")
            await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
          else if (turn.ends) throw turn.ends;
        })();
      },
    },
    stop.signal,
  );
  return result;
}

const refusal = (status: number, retryAfterSeconds?: number) =>
  new ApiRequestError({ message: "refused", status, retryAfterSeconds });

const ready: RealtimeEvent = { type: "ready" };
const changed = (action: string, ids: string[] | null = ["a"]): RealtimeEvent => ({
  type: "changed",
  changes: [{ action, ids, boards: null }],
});

afterEach(() => {
  focusManager.setFocused(undefined);
});

describe("realtime: what a change leaves stale", () => {
  it("invalidates the keys of each action's subject and the audit log", async () => {
    const { invalidated } = await run([{ events: [changed("member.invited")] }]);
    expect(invalidated).toEqual(
      expect.arrayContaining([[...organizationsKeys.active(ORG)], [...auditKeys.scope(ORG)]]),
    );
    expect(invalidated).not.toContainEqual([...aiKeys.scope(ORG)]);
  });

  it("invalidates the whole organization on ready, on an action it does not know, and on changes: null", async () => {
    const whole = staleInOrganization(ORG).map((key) => [...key]);
    for (const events of [
      [ready],
      [changed("invoice.paid")],
      [{ type: "changed", changes: null } as RealtimeEvent],
    ]) {
      const { invalidated } = await run([{ events }]);
      expect(invalidated).toEqual(expect.arrayContaining(whole));
    }
    expect(staleAfterChange({ action: "invoice.paid", boards: null }, ORG)).toEqual(
      staleInOrganization(ORG),
    );
  });

  it("gathers a burst of changes into one invalidation per key", async () => {
    const burst = Array.from({ length: 50 }, (_, i) => changed("member.joined", [`id-${i}`]));
    const { invalidated } = await run([{ events: burst }]);
    const active = invalidated.filter(
      (key) => JSON.stringify(key) === JSON.stringify(organizationsKeys.active(ORG)),
    );
    expect(active).toHaveLength(1);
  });
});

describe("realtime: a change on a board", () => {
  const [ONE, OTHER, ELSEWHERE] = [
    { id: "board-one", projectId: "project-one" },
    { id: "board-other", projectId: "project-one" },
    { id: "board-elsewhere", projectId: "project-two" },
  ];

  /** What a tab reads that shows a board, its panels open. */
  const tabOn = (boardId: string) => [
    boardKeys.detail(ORG, boardId),
    boardKeys.publicLink(ORG, boardId),
    boardKeys.publications(ORG, boardId),
    proposalsKeys.board(ORG, boardId),
    versionsKeys.board(ORG, boardId),
    versionsKeys.detail(ORG, boardId, "version", null),
    commentsKeys.threads(ORG, boardId, "open"),
    screenKeys.play(ORG, boardId, null),
    screenKeys.outline(ORG, boardId),
    designKeys.tokens(ORG, boardId),
    designKeys.delivery(ORG, boardId),
  ];
  const lists = [ONE, ELSEWHERE].map(({ projectId }) => boardKeys.list(ORG, projectId));

  /** Which of these queries a change leaves to be read again. */
  function readAgain(
    change: Parameters<typeof staleAfterChange>[0],
    keys: readonly (readonly unknown[])[],
  ) {
    const client = new QueryClient();
    for (const key of keys) client.setQueryData(key, "read");
    for (const queryKey of staleAfterChange(change, ORG))
      void client.invalidateQueries({ queryKey });
    const again = keys.filter((key) => client.getQueryState(key)?.isInvalidated);
    client.clear();
    return again;
  }

  it.each([
    "board.renamed",
    "page.changed",
    "node.archived",
    "screen.written",
    "screen.changed",
    "part.written",
    "variables.written",
    "asset.written",
    "file.added",
    "preview.captured",
    "thread.replied",
    "proposal.created",
    "version.restored",
  ])("%s: a tab on another board reads nothing of it again", (action) => {
    const change = { action, boards: [ONE] };
    expect(readAgain(change, [...tabOn(OTHER.id), ...tabOn(ELSEWHERE.id)])).toEqual([]);
    expect(readAgain(change, [boardKeys.list(ORG, ELSEWHERE.projectId)])).toEqual([]);
  });

  it("reads the board it reached again, its panels and the lists its card is in", () => {
    const on = (action: string) =>
      readAgain({ action, boards: [ONE] }, [...tabOn(ONE.id), boardKeys.recent(ORG), ...lists]);
    const cards = [boardKeys.recent(ORG), boardKeys.list(ORG, ONE.projectId)];
    expect(on("version.restored")).toEqual(expect.arrayContaining([...tabOn(ONE.id), ...cards]));
    expect(on("screen.written")).toEqual(
      expect.arrayContaining([
        boardKeys.detail(ORG, ONE.id),
        proposalsKeys.board(ORG, ONE.id),
        versionsKeys.board(ORG, ONE.id),
        screenKeys.outline(ORG, ONE.id),
        designKeys.tokens(ORG, ONE.id),
        ...cards,
      ]),
    );
    expect(on("thread.replied")).toEqual([commentsKeys.threads(ORG, ONE.id, "open")]);
    expect(on("proposal.created")).toEqual([proposalsKeys.board(ORG, ONE.id)]);
    // A card's picture alone.
    expect(on("preview.captured")).toEqual(cards);
  });

  it("reads every board it names again, and every board's when it names none", () => {
    const tabs = [...tabOn(ONE.id), ...tabOn(OTHER.id), ...tabOn(ELSEWHERE.id)];
    const details = [ONE, OTHER, ELSEWHERE].map(({ id }) => boardKeys.detail(ORG, id));
    expect(readAgain({ action: "variables.written", boards: [ONE, OTHER] }, details)).toEqual(
      details.slice(0, 2),
    );
    expect(readAgain({ action: "version.restored", boards: null }, tabs)).toEqual(tabs);
    expect(readAgain({ action: "page.changed", boards: null }, lists)).toEqual(lists);
  });

  it("reads what a board may take from the others again once a part is written on any", () => {
    const library = designKeys.library(ORG, OTHER.id);
    expect(readAgain({ action: "part.written", boards: [ONE] }, [library])).toEqual([library]);
    expect(readAgain({ action: "screen.written", boards: [ONE] }, [library])).toEqual([]);
  });

  it("reads a change of the API before this one, which names no board", () => {
    const event = { type: "changed", changes: [{ action: "page.changed", ids: ["a"] }] };
    expect(realtimeEventSchema.parse(event)).toEqual({
      type: "changed",
      changes: [{ action: "page.changed", ids: ["a"], boards: null }],
    });
  });
});

describe("realtime: how it reconnects", () => {
  it("draws its waits with full jitter, growing while streams are cut before a heartbeat, to 30 s", async () => {
    const cut = Array.from({ length: 8 }, () => ({ events: [ready] }));
    const { waits } = await run(cut);
    const ceilings = [1, 2, 4, 8, 16, 30, 30, 30].map((s) => s * 1000);
    waits.forEach((wait, i) => {
      expect(wait).toBeGreaterThanOrEqual(0);
      expect(wait).toBeLessThan(ceilings[i] as number);
    });
    expect(Math.max(...waits.slice(5))).toBeGreaterThan(16_000);
  });

  it("starts again from its first wait once a stream lived a heartbeat past its ready", async () => {
    const turns: Turn[] = [
      ...Array.from({ length: 5 }, () => ({ events: [ready] })),
      { events: [ready], livedMs: 1000 },
    ];
    const { waits } = await run(turns);
    expect(waits.at(-1)).toBeLessThan(1000);
  });

  it("waits a 429's and a 503's Retry-After first", async () => {
    const { waits } = await run([
      { events: [], ends: refusal(429, 30) },
      { events: [], ends: refusal(503, 7) },
    ]);
    expect(waits[0]).toBeGreaterThanOrEqual(30_000);
    expect(waits[1]).toBeGreaterThanOrEqual(7000);
  });

  it("stops on a 401 or a 403", async () => {
    for (const status of [401, 403]) {
      const { opened, waits } = await run([
        { events: [], ends: refusal(status) },
        { events: [ready] },
      ]);
      expect({ status, opened, waits }).toEqual({ status, opened: 1, waits: [] });
    }
  });

  it("backs off to 30 s when ready never comes, the transport's deadline failing each stream", async () => {
    const timeout = new ApiRequestError({ message: "timed out", code: "TIMEOUT" });
    const { waits } = await run(Array.from({ length: 9 }, () => ({ events: [], ends: timeout })));
    expect(waits.slice(-3).every((wait) => wait < REALTIME_MAX_WAIT_MS)).toBe(true);
    expect(Math.max(...waits.slice(5))).toBeGreaterThan(16_000);
  });

  it("aborts a stream silent for two heartbeats and opens another", async () => {
    const { opened } = await run([{ events: [ready], ends: "hang" }, { events: [ready] }], {
      heartbeatMs: 5,
    });
    expect(opened).toBe(2);
  });
});

describe("realtime: in front only", () => {
  it("runs while focused, stops when the app leaves the front, and runs again when it comes back", () => {
    const calls: string[] = [];
    focusManager.setFocused(true);
    const unsubscribe = whileFocused(() => {
      calls.push("start");
      return () => calls.push("stop");
    });
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    unsubscribe();
    expect(calls).toEqual(["start", "stop", "start", "stop"]);
  });
});

describe("realtime: a read in flight when a change arrives", () => {
  function held() {
    let runs = 0;
    let release: () => void = () => {};
    const fn = () => {
      runs++;
      const run = runs;
      return new Promise<number>((resolve) => {
        release = () => resolve(run);
      });
    };
    return { fn, runs: () => runs, release: () => release() };
  }

  it("reads it once more after it lands: the read began before the change", async () => {
    const client = new QueryClient();
    const read = held();
    const key = ["organizations", { organizationId: ORG }, "active"];
    const first = client.fetchQuery({ queryKey: key, queryFn: read.fn });
    await waitUntil(() => read.runs() === 1);
    // Observed, so a stale query is read again.
    const observer = new QueryObserver(client, { queryKey: key, queryFn: read.fn });
    const unsubscribe = observer.subscribe(() => undefined);
    invalidateKeepingReads(client, key);
    read.release();
    await first;
    await waitUntil(() => read.runs() === 2);
    read.release();
    await waitUntil(() => client.getQueryState(key)?.data === 2);
    expect({ runs: read.runs(), data: client.getQueryState(key)?.data }).toEqual({
      runs: 2,
      data: 2,
    });
    unsubscribe();
    client.clear();
  });

  it("never cuts a next page being loaded", async () => {
    const client = new QueryClient();
    const key = ["items-like", { organizationId: ORG }];
    let releaseNext: () => void = () => {};
    const observer = new InfiniteQueryObserver(client, {
      queryKey: key,
      initialPageParam: 0,
      getNextPageParam: (last: number) => (last < 2 ? last + 1 : undefined),
      queryFn: ({ pageParam }) =>
        pageParam === 0
          ? Promise.resolve(0)
          : new Promise<number>((resolve) => {
              releaseNext = () => resolve(pageParam);
            }),
    });
    const unsubscribe = observer.subscribe(() => undefined);
    await waitUntil(() => observer.getCurrentResult().data?.pages.length === 1);
    const next = observer.fetchNextPage();
    invalidateKeepingReads(client, key);
    releaseNext();
    const result = await next;
    expect(result.data?.pages).toEqual([0, 1]);
    unsubscribe();
    client.clear();
  });
});

async function waitUntil(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 2000 && !condition(); i++)
    await new Promise<void>((resolve) => setImmediate(resolve));
  expect(condition()).toBe(true);
}
