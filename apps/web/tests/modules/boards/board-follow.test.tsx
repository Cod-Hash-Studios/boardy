import { expect, it, jest } from "bun:test";
import { type LivePeer, LiveRoom } from "@app/data/modules/live/hooks";
import type { LiveEvent } from "@app/types/modules/live/dto";
import type { LiveMovesInput } from "@app/types/modules/live/inputs";
import { act, screen, waitFor } from "@testing-library/react";
import { BoardFollow, FOLLOW_GRACE_MS } from "@/modules/boards/components/board-follow";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const PAGE = "00000000-0000-4000-8000-0000000000e1";
const JULIAN = "00000000-0000-4000-8000-0000000000f2";

/** The board's own room, fed by hand: what it hears is what the test pushes. */
function roomOf(me: string) {
  const sent: LiveMovesInput[] = [];
  const queue: LiveEvent[] = [];
  let wake: (() => void) | null = null;
  const room = new LiveRoom({
    open: (signal) => {
      signal.addEventListener("abort", () => wake?.());
      return (async function* () {
        while (!signal.aborted) {
          while (queue.length === 0 && !signal.aborted)
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          const next = queue.shift();
          if (next) yield next;
        }
      })();
    },
    send: async (moves) => {
      sent.push(moves);
    },
    wait: async () => {},
    random: () => 0,
  });
  const left = new AbortController();
  void room.run(left.signal);
  const hears = (event: LiveEvent) => {
    queue.push(event);
    wake?.();
  };
  hears({
    type: "joined",
    connection: "mine",
    key: "k".repeat(43),
    userId: me,
    heartbeatMs: 10_000,
  });
  hears({
    type: "present",
    person: { connection: "his", userId: JULIAN, name: "Julian", image: null },
    pageId: PAGE,
  });
  return { room, sent, hears, leave: () => left.abort() };
}

const moved = (
  follows: string | null,
  cursor: { x: number; y: number } | null = null,
): LiveEvent => ({
  type: "moved",
  connection: "his",
  pageId: PAGE,
  cursor,
  drag: null,
  follows,
});

/**
 * Waits until the room heard this of him. A move changes no roster, so the room is listened to:
 * call it in the same turn as the event, before the room reads it.
 */
async function heard(room: LiveRoom, of: (peer: LivePeer) => boolean) {
  let seen = false;
  const off = room.onMoves((peers) => {
    seen ||= [...peers.values()].some((peer) => peer.userId === JULIAN && of(peer));
  });
  await waitFor(() => expect(seen).toBe(true));
  off();
}

function follow() {
  const me = profile({ activeOrganizationId: ORGANIZATION_A });
  const { room, sent, hears, leave } = roomOf(me.id);
  const ended: string[] = [];
  const shown = () =>
    renderWithProviders(
      <BoardFollow
        room={room}
        person={{ userId: JULIAN, name: "Julian" }}
        pageId={PAGE}
        onPage={() => {}}
        onEnd={() => ended.push("ended")}
      />,
      { queryClient: signedInCache(me) },
    );
  return { me: me.id, room, sent, hears, leave, ended, shown };
}

it("BRD-44: the one followed starting to follow back takes the lead: the first follow ends, said so", async () => {
  const { me, room, hears, leave, ended, shown } = follow();
  shown();
  expect(screen.getByText(t("boards.board.follow.following", { name: "Julian" }))).not.toBeNull();
  // He moves, following no one: nothing ends.
  hears(moved(null));
  await heard(room, (peer) => peer.follows === null);
  expect(ended).toEqual([]);
  // He chooses this person's avatar: he is led now, and says so here.
  hears(moved(me));
  await waitFor(() => expect(ended).toEqual(["ended"]));
  expect(
    await screen.findByText(t("boards.board.follow.led", { name: "Julian" }), asWritten),
  ).not.toBeNull();
  leave();
});

it("BRD-44: following someone who already follows this person leads no one astray: the later follow stands", async () => {
  const { me, room, hears, leave, ended, shown } = follow();
  // The room heard he follows this person before the follow begins.
  hears(moved(me));
  await heard(room, (peer) => peer.follows === me);
  shown();
  // He keeps following: every move of his says so again, and nothing ends.
  hears(moved(me, { x: 4, y: 2 }));
  await heard(room, (peer) => peer.cursor?.x === 4);
  expect(ended).toEqual([]);
  leave();
});

it("BRD-44: who reloads or loses the network a moment is followed on; gone for good, the follow ends, said so", async () => {
  const { hears, leave, ended, shown } = follow();
  shown();
  jest.useFakeTimers();
  try {
    const settle = () => act(async () => void (await new Promise(process.nextTick)));
    hears({ type: "left", connection: "his" });
    await settle();
    act(() => void jest.advanceTimersByTime(FOLLOW_GRACE_MS - 1));
    expect(ended).toEqual([]);
    // Back, as another tab: the wait is over, however long he stays.
    hears({
      type: "present",
      person: { connection: "again", userId: JULIAN, name: "Julian", image: null },
      pageId: PAGE,
    });
    await settle();
    act(() => void jest.advanceTimersByTime(FOLLOW_GRACE_MS * 2));
    expect(ended).toEqual([]);
    hears({ type: "left", connection: "again" });
    await settle();
    act(() => void jest.advanceTimersByTime(FOLLOW_GRACE_MS));
    expect(ended).toEqual(["ended"]);
  } finally {
    jest.useRealTimers();
  }
  expect(
    await screen.findByText(t("boards.board.follow.left", { name: "Julian" }), asWritten),
  ).not.toBeNull();
  leave();
});
