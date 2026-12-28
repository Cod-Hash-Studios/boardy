import { describe, expect, it } from "bun:test";
import type { LiveEvent } from "@app/types/modules/live/dto";
import type { LiveMovesInput } from "@app/types/modules/live/inputs";
import { LiveRoom } from "../src/modules/live/hooks";

/** A room fed by hand: each `open()` takes the next script of events, held open until `end()`. */
function scripted() {
  const sent: LiveMovesInput[] = [];
  const opens: { push(event: LiveEvent): void; end(): void }[] = [];
  const room = new LiveRoom({
    open: (signal) => {
      const queue: LiveEvent[] = [];
      let wake: (() => void) | null = null;
      let ended = false;
      opens.push({
        push(event) {
          queue.push(event);
          wake?.();
        },
        end() {
          ended = true;
          wake?.();
        },
      });
      signal.addEventListener("abort", () => {
        ended = true;
        wake?.();
      });
      return (async function* () {
        for (;;) {
          while (queue.length === 0 && !ended)
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          const next = queue.shift();
          if (!next) return;
          yield next;
        }
      })();
    },
    send: async (moves) => {
      sent.push(moves);
    },
    wait: async () => {},
    random: () => 0,
  });
  return { room, sent, opens };
}

const joined = (n = 1): LiveEvent => ({
  type: "joined",
  connection: `me-${n}`,
  key: `k${n}`.padEnd(43, "x"),
  userId: "u-me",
  heartbeatMs: 10_000,
});
const present = (connection: string, userId: string, name: string): LiveEvent => ({
  type: "present",
  person: { connection, userId, name, image: null },
  pageId: null,
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const PAGE = "00000000-0000-4000-8000-000000000001";

describe("a board's room, as a tab holds it (BRD-08)", () => {
  it("lists the others one per tab, never this person's own tabs, and drops who left", async () => {
    const { room, opens } = scripted();
    const left = new AbortController();
    void room.run(left.signal);
    await tick();
    opens[0]?.push(joined());
    opens[0]?.push(present("a", "u-julian", "Julian"));
    opens[0]?.push(present("b", "u-julian", "Julian"));
    opens[0]?.push(present("c", "u-me", "Nathaniel"));
    await tick();
    expect(room.people().map((p) => p.connection)).toEqual(["a", "b"]);
    const before = room.people();
    opens[0]?.push({
      type: "moved",
      connection: "a",
      pageId: PAGE,
      cursor: { x: 1, y: 2 },
      drag: null,
    });
    await tick();
    // A move changes no roster: the bar does not draw again.
    expect(room.people()).toBe(before);
    opens[0]?.push({ type: "left", connection: "b" });
    await tick();
    expect(room.people().map((p) => p.connection)).toEqual(["a"]);
    left.abort();
  });

  it("sends at most one move per 50 ms, the latest standing for the rest, with its context once", async () => {
    const { room, sent, opens } = scripted();
    const left = new AbortController();
    void room.run(left.signal);
    await tick();
    opens[0]?.push(joined());
    await tick();
    for (let x = 0; x < 10; x++) room.move(PAGE, { x, y: 0 }, null);
    room.context(PAGE, { selection: [], view: { x: 0, y: 0, w: 10, h: 10 } });
    await tick();
    expect(sent).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(sent).toHaveLength(2);
    expect(sent[1]?.cursor).toEqual({ x: 9, y: 0 });
    expect(sent[1]?.context).toBeDefined();
    expect(sent.every((moves) => moves.key === "k1".padEnd(43, "x"))).toBeTrue();
    // A context sent alone repeats the cursor: the others keep drawing it.
    room.context(PAGE, { selection: [], view: { x: 1, y: 1, w: 10, h: 10 } });
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(sent.at(-1)?.cursor).toEqual({ x: 9, y: 0 });
    left.abort();
  });

  it("keeps the part of the page each of the others shows, and tells its own again to who arrives", async () => {
    const { room, sent, opens } = scripted();
    const left = new AbortController();
    void room.run(left.signal);
    await tick();
    opens[0]?.push(joined());
    await tick();
    room.context(PAGE, { selection: [], view: { x: 5, y: 5, w: 100, h: 50 } });
    await new Promise((resolve) => setTimeout(resolve, 70));
    const told = sent.length;
    expect(sent.at(-1)?.context?.view).toEqual({ x: 5, y: 5, w: 100, h: 50 });
    // Julian arrives: he was told nothing of this tab's view yet.
    opens[0]?.push(present("a", "u-julian", "Julian"));
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(sent.length).toBe(told + 1);
    expect(sent.at(-1)?.context?.view).toEqual({ x: 5, y: 5, w: 100, h: 50 });
    let peers: ReadonlyMap<string, { view: unknown; pageId: string | null }> = new Map();
    room.onMoves((heard) => {
      peers = heard;
    });
    const view = { x: -40, y: 20, w: 1440, h: 900 };
    opens[0]?.push({
      type: "moved",
      connection: "a",
      pageId: PAGE,
      cursor: null,
      drag: null,
      view,
    });
    // A move that names no view keeps the last told; another page's forgets it.
    opens[0]?.push({
      type: "moved",
      connection: "a",
      pageId: PAGE,
      cursor: { x: 1, y: 1 },
      drag: null,
    });
    await tick();
    expect(peers.get("a")?.view).toEqual(view);
    opens[0]?.push({
      type: "moved",
      connection: "a",
      pageId: "00000000-0000-4000-8000-000000000002",
      cursor: null,
      drag: null,
    });
    await tick();
    expect(peers.get("a")?.view).toBeNull();
    // Whom this tab follows is told once, and whom another follows is kept until it says otherwise.
    const before = sent.length;
    room.follow("u-julian");
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(sent.slice(before).map((moves) => moves.follows)).toEqual(["u-julian"]);
    opens[0]?.push({
      type: "moved",
      connection: "a",
      pageId: PAGE,
      cursor: null,
      drag: null,
      follows: "u-me",
    });
    opens[0]?.push({
      type: "moved",
      connection: "a",
      pageId: PAGE,
      cursor: { x: 2, y: 2 },
      drag: null,
    });
    await tick();
    expect((peers.get("a") as { follows?: string | null } | undefined)?.follows).toBe("u-me");
    // Whom someone follows is part of who is there: the roster says it, not only the next move.
    expect(room.people().find((peer) => peer.connection === "a")?.follows).toBe("u-me");
    left.abort();
  });

  it("joins again after a cut, forgetting who was there, and stops for good once its access ended", async () => {
    const { room, opens } = scripted();
    const left = new AbortController();
    const running = room.run(left.signal);
    await tick();
    opens[0]?.push(joined());
    opens[0]?.push(present("a", "u-julian", "Julian"));
    await tick();
    opens[0]?.end();
    await tick();
    expect(room.people()).toEqual([]);
    expect(opens).toHaveLength(2);
    opens[1]?.push(joined(2));
    opens[1]?.push({ type: "ended", reason: "ACCESS_ENDED" });
    await running;
    expect(room.ended).toBe("ACCESS_ENDED");
    expect(opens).toHaveLength(2);
  });

  it("BRD-73: tells the screen it plays with each move, again after a cut, and keeps the one each of the others plays", async () => {
    const { room, sent, opens } = scripted();
    const left = new AbortController();
    const [HOME, CART] = [1, 2].map((n) => `00000000-0000-4000-8000-00000000000${n}`) as [
      string,
      string,
    ];
    room.play(PAGE, HOME);
    void room.run(left.signal);
    await tick();
    opens[0]?.push(joined());
    await tick();
    expect(sent).toMatchObject([{ pageId: PAGE, cursor: null, drag: null, plays: HOME }]);
    // Joined again, it is another tab to the others: they are told anew.
    opens[0]?.end();
    await tick();
    opens[1]?.push(joined(2));
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(sent).toHaveLength(2);
    expect(sent[1]?.plays).toBe(HOME);

    opens[1]?.push({
      ...present("a", "u-julian", "Julian"),
      pageId: PAGE,
      plays: HOME,
    } as LiveEvent);
    await tick();
    expect(room.people()[0]).toMatchObject({ pageId: PAGE, plays: HOME });
    const told: (string | null)[] = [];
    room.subscribe(() => told.push(room.people()[0]?.plays ?? null));
    opens[1]?.push({
      type: "moved",
      connection: "a",
      pageId: PAGE,
      cursor: null,
      drag: null,
      plays: CART,
    });
    // A presence that names none, sent before the move was heard, takes nothing back.
    opens[1]?.push(present("a", "u-julian", "Julian"));
    await tick();
    // The bar names the screen: its change is one of the roster.
    expect(told).toEqual([CART]);
    expect(room.people()[0]?.plays).toBe(CART);
    left.abort();
  });
});
