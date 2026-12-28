import { afterEach, expect, it } from "bun:test";
import type { LivePeer, LiveRoom } from "@app/data/modules/live/hooks";
import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BoardPresence } from "@/modules/boards/components/board-presence";
import { PublishedPlay } from "@/modules/boards/components/published-play";
import type { PageSnapshot } from "@/modules/boards/engine/page-store";
import { type LivePeerView, PresenceLayer } from "@/modules/boards/engine/presence";
import { installApi, kept } from "../../helpers/api";
import { messageOf, renderWithProviders } from "../../helpers/render";

/** BRD-73: who plays a prototype is on its board, seen in the bar and on the screen before them. */
const t = messageOf();
const idOf = (n: number) => `00000000-0000-4000-8000-0000000000${n}`;
const [HOME, CART, PAGE] = [idOf(11), idOf(12), idOf(21)];
const TOKEN = "t".repeat(32);

const peer = (over: Partial<LivePeer>): LivePeer => ({
  connection: "a",
  userId: "u-julian",
  name: "Julian",
  image: null,
  pageId: PAGE,
  cursor: null,
  drag: null,
  view: null,
  follows: null,
  selection: [],
  plays: null,
  heardAt: 0,
  ...over,
});

const played = (id: string, title: string): PlayScreenDTO => ({
  id,
  title,
  path: `${title}.html`,
  w: 390,
  h: 844,
  frameH: 844,
  url: `https://screens.test/${title}?sig=x`,
  imageUrl: null,
  clipUrl: null,
  version: 1,
});

afterEach(() => document.querySelector("[data-presence]")?.remove());

it("BRD-73: a published prototype says its player is there with the screen before them, then that they leave", async () => {
  const api = installApi({ "POST /api/v1/public/board/presence": () => ({ data: null }) });
  const said = () => kept(api).map((call) => call.body as Record<string, unknown>);
  const { unmount } = renderWithProviders(
    <PublishedPlay
      token={TOKEN}
      prototype={{
        name: "Achat",
        device: "auto",
        screens: [played(HOME, "home"), played(CART, "cart")],
        prototype: { startId: CART, links: [], broken: [], states: [] },
        flows: [],
      }}
    />,
  );
  await waitFor(() => expect(said().at(-1)).toMatchObject({ token: TOKEN, plays: CART }));
  // The tab closed, no component leaves: the page itself says so, by a request that outlives it.
  act(() => void window.dispatchEvent(new Event("pagehide")));
  expect(said().at(-1)).toMatchObject({ token: TOKEN, leaving: true });
  expect(api.at(-1)?.keepalive).toBe(true);
  unmount();
});

it("BRD-73: the bar names what each plays, a visitor too, and choosing them follows them", async () => {
  const people = [
    peer({ plays: HOME }),
    // Their other tab, the board's, takes nothing from it.
    peer({ connection: "b" }),
    peer({ connection: "v.1", userId: "v.1", name: "", visitor: true, plays: CART }),
    peer({ connection: "v.2", userId: "v.2", name: "", visitor: true }),
  ];
  const room = { subscribe: () => () => {}, people: () => people } as unknown as LiveRoom;
  const followed: unknown[] = [];
  renderWithProviders(
    <BoardPresence
      room={room}
      titleOf={(id) => (id === HOME ? "Home" : undefined)}
      following={null}
      onFollow={(person) => followed.push(person)}
    />,
  );
  const button = (name: string) => screen.getByRole("button", { name });
  const julian = button(t("boards.board.follow.startPlaying", { name: "Julian", screen: "Home" }));
  const visitor = t("boards.board.presence.visitorName");
  const other = button(t("boards.board.follow.startPlayingElsewhere", { name: visitor }));
  expect(screen.getAllByRole("button")).toHaveLength(2);
  // Who only reads the board stays counted.
  expect(
    screen.getByRole("img", { name: t("boards.board.presence.visitors", { count: 1 }) }),
  ).not.toBeNull();
  const user = userEvent.setup();
  await user.click(julian);
  await user.click(other);
  expect(followed).toMatchObject([
    { userId: "u-julian", name: "Julian" },
    { userId: "v.1", name: visitor, visitor: true },
  ]);
});

it("BRD-73: the screen each plays is marked with their name, follows them to the next, and is gone with them", () => {
  const layer = new PresenceLayer("Visitor");
  document.body.append(layer.root);
  const at = (id: string, x: number) => [id, { id, x, y: 0, w: 400, h: 800 }] as const;
  const page = {
    pageId: PAGE,
    revision: 1,
    nodes: new Map(),
    screens: new Map([at(HOME, 0), at(CART, 500)]),
  } as unknown as PageSnapshot;
  const draw = (peers: LivePeerView[], zoom = 1) =>
    layer.draw(new Map(peers.map((one) => [one.connection, one])), page, { x: 0, y: 0, zoom });
  const marks = () =>
    [...layer.root.querySelectorAll<HTMLElement>("[data-played-by]")].map((mark) => [
      mark.dataset.playedBy,
      mark.parentElement?.dataset.played,
    ]);
  const visitor = peer({ connection: "v.1", userId: "v.1", name: "", visitor: true, plays: HOME });
  draw([peer({ plays: HOME }), visitor]);
  expect(marks()).toEqual([
    ["Julian", HOME],
    ["Visitor", HOME],
  ]);
  draw([peer({ plays: CART }), visitor]);
  expect(marks()).toContainEqual(["Julian", CART]);
  expect(marks()).toHaveLength(2);
  // From afar the mark alone stays: its name would cover the screens beside it.
  const name = () => layer.root.querySelector<HTMLElement>("[data-played-by=Julian] span");
  expect(name()?.hidden).toBe(false);
  draw([peer({ plays: CART }), visitor], 0.1);
  expect(name()?.hidden).toBe(true);
  draw([]);
  expect(layer.root.childElementCount).toBe(0);
});
