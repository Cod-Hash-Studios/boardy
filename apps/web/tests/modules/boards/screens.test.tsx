import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import type {
  BoardDTO,
  PlayScreenDTO,
  PrototypeDTO,
  ScreenPlaceDTO,
} from "@app/types/modules/boards/dto";
import { CHANNEL_LIMITS, type ScreenCommand } from "@app/types/modules/screens/channel";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { BoardPhone } from "@/modules/boards/components/board-phone";
import { BoardPlay } from "@/modules/boards/components/board-play";
import { PlayFrame } from "@/modules/boards/components/play-frame";
import { screenNamed } from "@/modules/boards/components/play-player";
import { PlayState } from "@/modules/boards/components/play-state";
import { AT_ONCE } from "@/modules/boards/components/play-trail";
import {
  type PlayWord,
  playAtOf,
  playQueryOf,
  scaleIn,
} from "@/modules/boards/components/play-view";
import { type Played, PlayWindow } from "@/modules/boards/components/play-window";
import { RenameScreen } from "@/modules/boards/components/rename-screen";
import { usePlaceImage } from "@/modules/boards/components/use-place-image";
import { History, RecordingStore } from "@/modules/boards/engine/history";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import { emptySnapshot, type PageStore } from "@/modules/boards/engine/page-store";
import { useFullOrganization } from "@/stores/full-organization";
import { type ApiAnswers, eventStream, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { pageWindow, portsRead } from "../../helpers/page-port";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const PAGE = "00000000-0000-4000-8000-0000000000e1";
const ids = ["a1", "a2", "a3"].map((n) => `00000000-0000-4000-8000-0000000000${n}`);
const [HOME, CART, ACCOUNT] = ids as [string, string, string];
const cache = () => signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));

const place = (n: number, over: Partial<ScreenPlaceDTO> = {}): ScreenPlaceDTO => ({
  id: ids[n] as string,
  parentId: null,
  title: ["Accueil", "Panier", "Compte"][n] as string,
  path: `${["accueil", "panier", "compte"][n]}.html`,
  x: n * 500,
  y: 0,
  w: 390,
  h: 844,
  frameH: 844,
  drawnWarnings: [],
  faults: [],
  stillUrl: null,
  thumbUrl: null,
  largeUrl: null,
  sharpUrl: null,
  far: null,
  url: `https://screens.test/${n}.html?sig=x`,
  imageUrl: null,
  clipUrl: null,
  imageAt: null,
  imageW: null,
  version: 1,
  writtenAt: "2026-12-07T10:00:00.000Z",
  writtenByAgent: false,
  revision: 1,
  ...over,
});

const board = (myAccess: BoardDTO["myAccess"] = "edit"): BoardDTO => ({
  id: BOARD,
  projectId: "00000000-0000-4000-8000-0000000000c1",
  name: "Maquettes app",
  pages: [{ id: PAGE, name: "Parcours", position: 0, revision: 1 }],
  page: {
    id: PAGE,
    boardId: BOARD,
    name: "Parcours",
    position: 0,
    nodes: [],
    screens: [0, 1, 2].map((n) => place(n)),
    far: null,
    revision: 1,
  },
  myAccess,
  background: null,
  pass: null,
  lastChangedAt: "2026-12-06T10:00:00.000Z",
  revision: 1,
  filesSeal: "files",
  seal: "seal",
});

const played = (n: number): PlayScreenDTO => {
  const { id, title, path, w, h, frameH, url, imageUrl, clipUrl, version } = place(n);
  return { id, title, path, w, h, frameH, url, imageUrl, clipUrl, version };
};

type PlayQuery = Partial<Record<PlayWord, string>>;
/** What the player's address says. */
const playing = (query: PlayQuery = {}) => playAtOf((name) => query[name]);

/** Where the player went: it moves its address, and the test's own does not follow. */
const moved: string[] = [];
beforeEach(() => {
  moved.length = 0;
  for (const way of ["replaceState", "pushState"] as const)
    spyOn(window.history, way).mockImplementation(
      (_state, _title, url) => void moved.push(String(url)),
    );
});

const JOINED = {
  type: "joined",
  connection: "mine",
  key: "k".repeat(43),
  userId: "u-me",
  heartbeatMs: 10_000,
} as const;
const UNLINKED: PrototypeDTO = { startId: null, links: [], broken: [], states: [] };

function servePlay(access: BoardDTO["myAccess"], prototype = UNLINKED, routes: ApiAnswers = {}) {
  return installApi({
    "GET /api/v1/boards/{id}": () => ({ data: success(board(access)) }),
    "GET /api/v1/boards/{id}/play": () => ({
      data: success({
        boardId: BOARD,
        pageId: PAGE,
        screens: [0, 1, 2].map(played),
        prototype,
        flows: [],
      }),
    }),
    // Who plays is on the board (BRD-73).
    "POST /api/v1/boards/{id}/live": () => ({
      stream: eventStream("POST /api/v1/boards/{id}/live", [JOINED], { open: true }),
    }),
    "POST /api/v1/live/moves": () => ({ data: null }),
    ...routes,
  });
}

function play(
  query: PlayQuery = {},
  access: BoardDTO["myAccess"] = "edit",
  prototype?: PrototypeDTO,
  routes?: ApiAnswers,
) {
  const api = servePlay(access, prototype, routes);
  const drawn = renderWithProviders(<BoardPlay boardId={BOARD} pageId={PAGE} />, {
    queryClient: cache(),
    search: new URLSearchParams(query).toString(),
  });
  return { ...drawn, api };
}

it("PRO-01: plays the page's first screen in its phone, sandboxed, from its own origin", async () => {
  play();
  const frame = await screen.findByTitle("Accueil");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-pointer-lock");
  expect(frame.getAttribute("src")).toBe("https://screens.test/0.html?sig=x&play=1&run=1");
  expect(screen.getAllByText("Accueil · 1 of 3").length).toBeGreaterThan(0);
});

it("keeps the played screen's frame while its version holds: a new address alone does not reload it", async () => {
  let served = { sig: "x", version: 1 };
  installApi({
    "GET /api/v1/boards/{id}": () => ({ data: success(board()) }),
    "GET /api/v1/boards/{id}/play": () => ({
      data: success({
        boardId: BOARD,
        pageId: PAGE,
        screens: [0, 1, 2].map((n) => ({
          ...played(n),
          url: `https://screens.test/${n}.html?sig=${served.sig}`,
          version: served.version,
        })),
        prototype: UNLINKED,
        flows: [],
      }),
    }),
  });
  const client = cache();
  renderWithProviders(<BoardPlay boardId={BOARD} pageId={PAGE} />, {
    queryClient: client,
  });
  expect((await screen.findByTitle("Accueil")).getAttribute("src")).toBe(
    "https://screens.test/0.html?sig=x&play=1&run=1",
  );
  // The address window turns: the same content under a new signature.
  served = { sig: "y", version: 1 };
  await act(() => client.invalidateQueries());
  expect(screen.getByTitle("Accueil").getAttribute("src")).toBe(
    "https://screens.test/0.html?sig=x&play=1&run=1",
  );
  // The screen written again: its frame loads the new content.
  served = { sig: "z", version: 2 };
  await act(() => client.invalidateQueries());
  await waitFor(() =>
    expect(screen.getByTitle("Accueil").getAttribute("src")).toBe(
      "https://screens.test/0.html?sig=z&play=1&run=1",
    ),
  );
});

it("BRD-73: who plays a board is on it, with the screen before them", async () => {
  const { api } = play({ screen: CART });
  await screen.findByTitle("Panier");
  const told = () => api.filter(({ route }) => route === "POST /api/v1/live/moves");
  await waitFor(() =>
    expect(told().at(-1)?.body).toMatchObject({ pageId: PAGE, cursor: null, plays: CART }),
  );
});

it("PRO-01: plays the screen `?screen=` names", async () => {
  play({ screen: CART });
  expect((await screen.findByTitle("Panier")).getAttribute("src")).toBe(
    "https://screens.test/1.html?sig=x&play=1&run=1",
  );
});

/** Time passed, as the player's clock tells it, with none waited for. */
function later(ms: number) {
  ahead += ms;
  spyOn(performance, "now").mockImplementation(() => clock() + ahead);
}
const clock = performance.now.bind(performance);
let ahead = 0;

/** A frame's own window, as a browser gives it (happy-dom lays none for an iframe), and its page's words. */
async function pageIn(title: string) {
  const told: (ScreenCommand & { v: number })[] = [];
  const { own, given } = pageWindow(await screen.findByTitle(title), (port) => {
    port.onmessage = (event) => told.push(event.data);
  });
  const ready = (source: MessagePort | null = own) =>
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "boardy:ready" }, source }));
    });
  const say = (message: object) => given.at(-1)?.postMessage({ v: 1, ...message });
  /** The person's press in the page, which it tells and the browser alone vouches for. */
  const vouched = (userActivation: object | null = { isActive: true }) =>
    act(() => {
      const event = new MessageEvent("message", { data: { type: "boardy:act" }, source: own });
      window.dispatchEvent(Object.assign(event, { userActivation }));
    });
  const press = (link: { path: string; over?: string; transition?: string; when?: string }) => {
    vouched();
    say({ type: "open", ...link });
  };
  /** What it was told the screens share, none of its other orders. */
  const shared = () => told.filter(({ type }) => type === "state");
  return { given, ready, say, told, shared, vouched, press };
}

it("PRO-02: a link of the screen, told through the port its own frame alone is given, opens the screen it names", async () => {
  play();
  const { given, ready, press } = await pageIn("Accueil");
  // From another window: given no port.
  ready(null);
  expect(given).toEqual([]);
  ready();
  press({ path: "panier.html" });
  await waitFor(() => expect(moved.join()).toContain(CART));
  expect(screenNamed([played(2)], "https://x.test/b/compte.html?sig=1")).toBe(ids[2] ?? null);
  expect(screenNamed([played(2)], "ailleurs.html")).toBeNull();
});

it("PRO-02: follows a link on the person's press alone, whichever of the two is told first", async () => {
  play();
  const { ready, say, vouched } = await pageIn("Accueil");
  ready();
  const settled = () => act(portsRead);
  // Asked by the page itself, with no word of the browser's, or its word that nothing was pressed.
  say({ type: "open", path: "panier.html" });
  vouched(null);
  vouched({ isActive: false, hasBeenActive: true });
  await settled();
  expect(moved).toEqual([]);
  // What it asked a while ago is not where the person's press leads.
  later(200);
  vouched();
  await settled();
  expect(moved).toEqual([]);
  say({ type: "open", path: "compte.html" });
  await waitFor(() => expect(moved).toHaveLength(1));
  expect(moved[0]).toContain(ACCOUNT);
  later(500);
  say({ type: "open", path: "panier.html" });
  await settled();
  expect(moved).toHaveLength(1);
  vouched();
  await waitFor(() => expect(moved).toHaveLength(2));
  // Kept by the page past what a browser counts.
  later(500);
  vouched();
  later(5_100);
  say({ type: "open", path: "compte.html" });
  await settled();
  expect(moved).toHaveLength(2);
});

it("PRO-02: a press the browser vouches for again and again leads one screen on, not hundreds", async () => {
  play();
  const { ready, press } = await pageIn("Accueil");
  ready();
  const settled = () => act(portsRead);
  for (let n = 0; n < 50; n++) {
    press({ path: n % 2 ? "panier.html" : "compte.html" });
    await settled();
  }
  expect(moved).toHaveLength(1);
  // Pressed again at once, the last link waits for the move before it: none is lost.
  await waitFor(() => expect(moved).toHaveLength(2));
  expect(moved[1]).toContain(CART);
});

it("PRO-14: the screen before stays until the next one has its page, then waits unseen, as it was left", async () => {
  servePlay("view");
  const at = (query: PlayQuery) => (
    <SearchParamsContext.Provider value={new URLSearchParams(query) as never}>
      <BoardPlay boardId={BOARD} pageId={PAGE} />
    </SearchParamsContext.Provider>
  );
  const { rerender } = renderWithProviders(at({ screen: HOME }), { queryClient: cache() });
  const before = await screen.findByTitle("Accueil");
  rerender(at({ screen: CART }));
  const next = await screen.findByTitle("Panier");
  expect(next.className).toContain("invisible");
  expect(screen.getByTitle("Accueil") === before).toBe(true);
  (await pageIn("Panier")).ready();
  await waitFor(() => expect(before.className).toContain("invisible"));
  expect(screen.getByTitle("Accueil") === before).toBe(true);
  // The same frame, never loaded again for having been shown.
  expect(screen.getByTitle("Panier") === next).toBe(true);
  expect(next.className).not.toContain("invisible");
});

it("PRO-15: a link lays its screen over the one shown, which is heard no more until it goes", async () => {
  play({ screen: HOME });
  const page = await pageIn("Accueil");
  page.ready();
  page.press({ path: "panier.html", over: "right" });
  await waitFor(() => expect(moved).toHaveLength(1));
  expect(moved[0]).toContain(`screen=${HOME}&over=${CART}&side=right`);
  // A word of no list says nothing: the link leads where it names, as any.
  later(500);
  page.press({ path: "panier.html", over: "ailleurs", transition: "x".repeat(20) });
  await waitFor(() => expect(moved).toHaveLength(2));
  expect(moved[1]).toContain(`screen=${CART}`);
  expect(moved[1]).not.toContain("over=");
});

it("PRO-15: laid over, a screen is a dialog its own page, Escape and the veil close, and whose links lead out", async () => {
  play({ screen: HOME, over: CART, side: "bottom", as: "screen" }, "comment");
  const dialog = await screen.findByRole("dialog", { name: "Panier" });
  const [under, over] = [await pageIn("Accueil"), await pageIn("Panier")];
  under.ready();
  over.ready();
  expect(within(dialog).getByTitle("Panier").getAttribute("sandbox")).toBe("allow-scripts");
  expect(screen.getByTitle("Accueil").closest("[inert]")).not.toBeNull();
  // What is commented is what is seen.
  const [comment] = screen.getAllByRole("link", { name: t("boards.play.comment") });
  expect(comment?.getAttribute("href")).toContain(CART);

  under.press({ path: "compte.html" });
  over.say({ type: "close" });
  await waitFor(() => expect(moved).toHaveLength(1));
  const user = userEvent.setup();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Close Panier" }));
  over.press({ path: "accueil.html" });
  await waitFor(() => expect(moved).toHaveLength(4));
  for (const closed of moved) {
    expect(closed).toContain(`screen=${HOME}`);
    expect(closed).not.toContain("over=");
  }
  later(500);
  over.press({ path: "compte.html" });
  await waitFor(() => expect(moved[4]).toContain(`screen=${ACCOUNT}`));
  expect(playing({ over: CART, side: "partout" }).over).toEqual({ screen: CART, side: "center" });
});

it("PRO-15: the keyboard goes into the screen laid over, though the browser took it from the inert page before", async () => {
  const state = new PlayState();
  const windowOver = (over: Played["over"]) => (
    <PlayWindow
      played={{
        screen: played(0),
        when: null,
        move: AT_ONCE,
        near: [],
        over,
        state,
        onOpen: () => {},
        onWhen: () => {},
        onClose: () => {},
      }}
      on={played(0)}
      coming={null}
      onReady={() => {}}
      onGone={() => {}}
      run={false}
    />
  );
  const laid = { screen: played(1), side: "center" } as const;
  const { rerender } = renderWithProviders(windowOver(null));
  const under = screen.getByTitle("Accueil");
  under.focus();
  rerender(windowOver(laid));
  // Firefox does it of an inert page at the next frame, the one laid over not shown yet.
  under.blur();
  expect(document.activeElement?.tagName).toBe("BODY");
  fireEvent.load(screen.getByTitle("Panier"));
  expect(document.activeElement?.getAttribute("title")).toBe("Panier");
  rerender(windowOver(null));
  expect(document.activeElement?.getAttribute("title")).toBe("Accueil");
  // The keyboard elsewhere stays there.
  under.blur();
  rerender(windowOver(laid));
  fireEvent.load(screen.getByTitle("Panier"));
  expect(document.activeElement?.tagName).toBe("BODY");
});

it("PRO-16: what a screen shares is told to every page played with it, one opened later too, and to it, its word seen", async () => {
  play({ screen: HOME, over: CART });
  const [under, over] = [await pageIn("Accueil"), await pageIn("Panier")];
  under.ready();
  await waitFor(() =>
    expect(under.shared()).toEqual([{ v: 1, type: "state", seen: 0, values: {} }]),
  );
  under.say({ type: "state", n: 1, changes: { cart: "[1]", name: '"Ada"' } });
  under.say({ type: "state", n: 2, changes: { cart: "[1,2]", name: null } });
  const values = { cart: "[1,2]" };
  await waitFor(() =>
    expect(under.shared().at(-1)).toEqual({ v: 1, type: "state", seen: 2, values }),
  );
  over.ready();
  await waitFor(() => expect(over.shared()).toEqual([{ v: 1, type: "state", seen: 0, values }]));
  over.say({ type: "state", n: 1, changes: { count: "3" } });
  await waitFor(() =>
    expect(under.shared().at(-1)).toEqual({
      v: 1,
      type: "state",
      seen: 2,
      values: { ...values, count: "3" },
    }),
  );
});

it("PRO-16: a page that shares past the bounds, or under a name of no kind, changes nothing", async () => {
  play({ screen: HOME });
  const page = await pageIn("Accueil");
  page.ready();
  const changes = (of: Record<string, string | null>) => ({ type: "state", n: 1, changes: of });
  const half = "x".repeat(CHANNEL_LIMITS.state / 2);
  page.say(changes({ a: half }));
  page.say({ ...changes({ b: half }), n: 2 });
  page.say({ ...changes({ constructor: "1", "a b": "1" }), n: 3 });
  page.say({ ...changes({ __proto__: null, "": "1" }), n: 4 });
  page.say({
    ...changes(Object.fromEntries(Array.from({ length: 40 }, (_, n) => [`k${n}`, "1"]))),
    n: 5,
  });
  page.say({ ...changes({}), n: 6 });
  // Told what is held, so that a page whose word was refused shows it again.
  await waitFor(() =>
    expect(page.shared().at(-1)).toEqual({ v: 1, type: "state", seen: 6, values: { a: half } }),
  );
});

it("PRO-03: the arrows go to the previous and the next screen in the board's order", async () => {
  play({ screen: CART });
  await screen.findByTitle("Panier");
  const user = userEvent.setup();
  await user.click(
    screen.getAllByRole("button", { name: t("boards.play.next") })[0] as HTMLElement,
  );
  await user.click(
    screen.getAllByRole("button", { name: t("boards.play.previous") })[0] as HTMLElement,
  );
  expect(moved[0]).toContain(ACCOUNT);
  expect(moved[1]).toContain(HOME);
  await user.keyboard("{ArrowRight}");
  expect(moved[2]).toContain(ACCOUNT);
});

it("PRO-07: run for real, the screen may take the pointer, fill the display and start its sound, no more", async () => {
  play({ screen: CART, as: "window" }, "view");
  const frame = await screen.findByTitle("Panier");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-pointer-lock");
  expect(frame.getAttribute("allow")).toBe("fullscreen *; autoplay *");
  expect(frame.getAttribute("src")).toBe("https://screens.test/1.html?sig=x&play=1&run=1");
  // The next screen is run too; back to the prototype, the same screen, held as before.
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: t("boards.play.next") }));
  await user.click(screen.getByRole("button", { name: t("boards.play.stopRun") }));
  const [next, stopped] = moved;
  expect(next).toContain(ids[2] as string);
  expect(next).toContain("as=window");
  expect(stopped).toContain(ids[1] as string);
  expect(stopped).not.toContain("as=");
});

it("PRO-07: the controls fold as the person goes into the page, whenever the browser says it has the keyboard", async () => {
  play({ screen: CART, as: "window" }, "view");
  const frame = await screen.findByTitle("Panier");
  const quits = () => screen.queryAllByRole("button", { name: t("boards.play.stopRun") });
  // The window left for another: its page was not pressed.
  fireEvent.blur(window);
  await act(async () => {});
  expect(quits()).toHaveLength(1);
  // Firefox says the window lost the focus first, then to what.
  fireEvent.blur(window);
  frame.focus();
  await waitFor(() => expect(quits()).toHaveLength(0));
});

/** The window as wide, and as short, as a query asks: `hand` for what a finger points in. */
function onScreen(w: number, h: number, hand = false) {
  const answers = (one: string) => {
    const width = /width < (\d+)rem/.exec(one);
    const height = /height < (\d+)rem/.exec(one);
    if (width && w >= Number(width[1]) * 16) return false;
    if (height && h >= Number(height[1]) * 16) return false;
    return !one.includes("pointer: coarse") || hand;
  };
  return spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: /rem/.test(query) && query.split(",").some(answers),
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

it("PRO-25: one address opens as suits what it is opened on, whatever phone it names", async () => {
  const wide = { ...played(1), w: 1280, h: 800 };
  const open = async (query: PlayQuery, title: string) => {
    const { unmount } = play({ ...query }, "view", UNLINKED, {
      "GET /api/v1/boards/{id}/play": () => ({
        data: success({
          boardId: BOARD,
          pageId: PAGE,
          screens: [played(0), wide],
          prototype: UNLINKED,
          flows: [],
        }),
      }),
    });
    const frame = await screen.findByTitle(title);
    // The whole window has the one way out of it.
    const view = screen.queryByRole("button", { name: t("boards.play.stopRun") })
      ? "window"
      : frame.style.width;
    unmount();
    return view;
  };
  const computer = onScreen(1440, 900);
  // A phone's screen in its phone, a computer's in the window.
  expect(await open({}, "Accueil")).toBe("393px");
  expect(await open({ screen: CART }, "Panier")).toBe("window");
  expect(await open({ as: "window" }, "Accueil")).toBe("window");
  expect(await open({ as: "iphone-se" }, "Accueil")).toBe("375px");
  computer.mockRestore();
  // On a phone, upright or on its side, nothing is drawn around a screen but the phone itself.
  for (const [w, h] of [
    [390, 844],
    [844, 390],
  ] as const) {
    const phone = onScreen(w, h, true);
    expect(await open({}, "Accueil")).toBe("window");
    expect(await open({ as: "iphone-16", turned: "1" }, "Accueil")).toBe("window");
    phone.mockRestore();
  }
});

it("PRO-25: left, the whole window gives the player's tools back, with nothing said in the address", async () => {
  const wide = [0, 1].map((n) => ({ ...played(n), w: 1280, h: 800 }));
  play({}, "view", UNLINKED, {
    "GET /api/v1/boards/{id}/play": () => ({
      data: success({
        boardId: BOARD,
        pageId: PAGE,
        screens: wide,
        prototype: UNLINKED,
        flows: [],
      }),
    }),
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: t("boards.play.stopRun") }));
  expect(moved.at(-1)).not.toContain("as=");
  expect(screen.queryByRole("button", { name: t("boards.play.stopRun") })).toBeNull();
  expect((await screen.findByTitle("Accueil")).getAttribute("sandbox")).toBe("allow-scripts");
});

it("PRO-08: in a device, the page has the device's display for window, on its side once turned", async () => {
  play({ as: "iphone-16", turned: "1" }, "view");
  const frame = await screen.findByTitle("Accueil");
  expect([frame.style.width, frame.style.height]).toEqual(["852px", "393px"]);
  expect(frame.getAttribute("src")).toContain("run=1");
  expect(playing({ as: "computer", turned: "1" }).as).toBe("computer");
  expect(playQueryOf(playing({ as: "computer", turned: "1" }))).toEqual({ as: "computer" });
});

it("PRO-10: side by side, each device has its own window, held as in the prototype", async () => {
  play({ as: "compare", turned: "1" }, "view");
  await screen.findByTitle(`Accueil · ${t("boards.play.devices.computer")}`);
  const frames = [...document.querySelectorAll("iframe")];
  expect(frames.map((frame) => frame.style.width)).toEqual(["393px", "820px", "1440px"]);
  for (const frame of frames) {
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.hasAttribute("allow")).toBe(false);
  }
  // One scale for all, by what lacks most: the width here, then the height.
  const three = [
    { w: 400, h: 800 },
    { w: 800, h: 1200 },
    { w: 1400, h: 900 },
  ];
  expect(scaleIn(three, { w: 1396, h: 5000 })).toBe(0.5);
  expect(scaleIn(three, { w: 9000, h: 616 })).toBe(0.5);
  expect(scaleIn(three, { w: 9000, h: 9000 })).toBe(1);
});

it("PRO-07: a frame that changes what it may do is another frame, never one navigated under its old rights", async () => {
  const frame = (run: boolean) => <PlayFrame screen={played(0)} run={run} />;
  const { rerender } = renderWithProviders(frame(true));
  const run = screen.getByTitle("Accueil");
  rerender(frame(false));
  const held = screen.getByTitle("Accueil");
  expect(held === run).toBe(false);
  rerender(frame(true));
  expect(screen.getByTitle("Accueil") === held).toBe(false);
});

it("PRO-09: the link copied names the screen shown, even one the address left out", async () => {
  play({ as: "iphone-16", turned: "1" }, "view");
  await screen.findByTitle("Accueil");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: t("boards.play.link.copy") }));
  const copied = new URL(await navigator.clipboard.readText());
  expect(copied.origin).toBe(window.location.origin);
  expect(Object.fromEntries(copied.searchParams)).toEqual({
    page: PAGE,
    screen: ids[0] as string,
    as: "iphone-16",
    turned: "1",
  });
});

it("PRO-09: the link is copied from a screen run for real too, on a phone as on a computer", async () => {
  play({ as: "window", screen: CART }, "view");
  await screen.findByTitle("Panier");
  await userEvent.setup().click(screen.getByRole("button", { name: t("boards.play.link.copy") }));
  const copied = new URL(await navigator.clipboard.readText());
  expect(copied.searchParams.get("as")).toBe("window");
});

it("PRO-03: the arrows pressed in the list of sizes stay the list's", async () => {
  play({ screen: CART }, "view");
  await screen.findByTitle("Panier");
  const user = userEvent.setup();
  const [open] = screen.getAllByRole("button", { name: /^Shown in/ });
  await user.click(open as HTMLElement);
  await screen.findByRole("menu");
  await user.keyboard("{ArrowDown}{ArrowRight}{ArrowLeft}");
  expect(moved).toEqual([]);
});

it("PRO-07: asked at its size the screen is held to its scripts, and any other word is as none", async () => {
  play({ as: "screen" });
  const frame = await screen.findByTitle("Accueil");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(frame.hasAttribute("allow")).toBe(false);
  expect(playing({ as: "allow-same-origin" }).as).toBeUndefined();
});

it("PRO-05, PRO-06: who may only look has no Commenter; Quitter goes back to the board", async () => {
  play({}, "view");
  await screen.findByTitle("Accueil");
  expect(screen.queryAllByRole("link", { name: t("boards.play.comment") })).toEqual([]);
  expect(screen.getAllByRole("link", { name: t("boards.play.back") }).length).toBeGreaterThan(0);
});

const LINKED: PrototypeDTO = {
  startId: CART,
  links: [
    { from: CART, to: HOME },
    { from: HOME, to: CART },
  ],
  broken: [],
  states: [{ id: CART, names: ["empty"] }],
};

it("PRO-20: every screen is a press away, found by its name, with the states of the one shown", async () => {
  play({}, "view", LINKED);
  await screen.findByTitle("Panier");
  const user = userEvent.setup();
  const list = screen.getByRole("list", { name: t("boards.play.screens.title") });
  expect(within(list).getByRole("button", { name: "Panier" }).getAttribute("aria-current")).toBe(
    "true",
  );
  await user.click(within(list).getByRole("button", { name: "Empty" }));
  expect(moved.at(-1)).toContain("when=empty");
  await user.type(screen.getByRole("searchbox"), "ACCUEIL");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Compte" })).toBeNull());
  await user.click(screen.getByRole("button", { name: /^Accueil/ }));
  expect(moved.at(-1)).toContain(`screen=${HOME}`);
  expect(moved.at(-1)).not.toContain("when=");
});

it("PRO-23: a link opens its screen in the state it names, and a state no screen has is as laid", async () => {
  play({ screen: HOME }, "view", LINKED);
  const page = await pageIn("Accueil");
  page.ready();
  page.press({ path: "panier.html", when: "empty" });
  await waitFor(() => expect(moved.at(-1)).toContain("when=empty"));
  later(500);
  page.press({ path: "panier.html", when: "nowhere" });
  await waitFor(() => expect(moved).toHaveLength(2));
  expect(moved.at(-1)).toContain(`screen=${CART}`);
  expect(moved.at(-1)).not.toContain("when=");
});

it("PRO-12: plays the screen its page starts at, unless the address names another", async () => {
  const { unmount } = play({}, "view", LINKED);
  expect((await screen.findByTitle("Panier")).getAttribute("src")).toContain("/1.html");
  unmount();
  play({ screen: ACCOUNT }, "view", LINKED);
  expect((await screen.findByTitle("Compte")).getAttribute("src")).toContain("/2.html");
});

it("PRO-11: the map says where each screen leads, sets apart those no link reaches, and opens one shown as before", async () => {
  play({ as: "iphone-se", map: "1" }, "view", LINKED);
  const user = userEvent.setup();
  const linked = await screen.findByRole("list", { name: t("boards.play.map.title") });
  expect(within(linked).getAllByRole("listitem")).toHaveLength(2);
  expect(document.querySelectorAll("path[data-arrow]")).toHaveLength(1);
  const alone = screen.getByRole("list", { name: t("boards.play.map.alone") });
  expect(within(alone).getByRole("button").getAttribute("aria-label")).toBe("Open Compte");
  // Who may only look chooses no start.
  expect(screen.queryByRole("button", { name: /^Commencer/ })).toBeNull();
  await user.click(
    within(linked).getByRole("button", { name: "Open Panier, which leads to Accueil" }),
  );
  const [went] = moved;
  expect(went).toContain(CART);
  expect(went).toContain("as=iphone-se");
  expect(went).not.toContain("map=");
});

it("PRO-11, PRO-22: past what a map can show, it opens on the journey being played, at its screen", async () => {
  const idOf = (n: number) => `00000000-0000-4000-8000-0000000007${String(n).padStart(2, "0")}`;
  const screens = Array.from({ length: 70 }, (_, n) => ({
    ...played(0),
    id: idOf(n),
    title: `Écran ${n}`,
    path: `ecran-${n}.html`,
  }));
  const flowOf = (name: string, from: number, to: number) => ({
    id: idOf(from),
    name,
    within: "App",
    screens: screens.slice(from, to).map((one) => one.id),
  });
  const shown: (string | null)[] = [];
  const scroll = spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
    this: Element,
  ) {
    shown.push(this.getAttribute("aria-label"));
  });
  const prototype = {
    ...UNLINKED,
    links: [
      { from: idOf(40), to: idOf(41) },
      { from: idOf(0), to: idOf(41) },
      { from: idOf(0), to: idOf(1) },
    ],
  };
  const flows = [flowOf("Accueil", 0, 40), flowOf("Courses", 40, 70)];
  play({ map: "1", screen: idOf(41) }, "view", prototype, {
    "GET /api/v1/boards/{id}/play": () => ({
      data: success({ boardId: BOARD, pageId: PAGE, screens, prototype, flows }),
    }),
  });
  const cards = async () =>
    within(await screen.findByRole("list", { name: t("boards.play.map.title") }))
      .getAllByRole("button")
      .map((card) => card.getAttribute("aria-label"));
  // Its own links alone, the screen being played brought in sight.
  expect(await cards()).toEqual(["Open Écran 40, which leads to Écran 41", "Open Écran 41"]);
  expect([...new Set(shown)]).toEqual(["Open Écran 41"]);
  const user = userEvent.setup();
  const journey = screen.getByRole("combobox", { name: t("boards.play.screens.journeys") });
  expect(journey.textContent).toBe("App › Courses");
  await user.click(journey);
  await user.click(await screen.findByRole("option", { name: "App › Accueil" }));
  await waitFor(async () => expect(await cards()).toHaveLength(2));
  // Another journey opens on its first step.
  await waitFor(() => expect(shown.at(-1)).toBe("Open Écran 0, which leads to Écran 41, Écran 1"));
  await user.click(journey);
  await user.click(await screen.findByRole("option", { name: t("boards.play.map.page") }));
  await waitFor(async () => expect(await cards()).toHaveLength(4));
  scroll.mockRestore();
});

it("PRO-12: who may edit chooses the start on the map, against the revision read, the focus kept on its card", async () => {
  const writes: unknown[] = [];
  play({ map: "1" }, "edit", LINKED, {
    "PATCH /api/v1/screens/{id}": ({ path, body, headers }) => {
      writes.push({ path, body, match: headers?.["If-Match"] });
      return { error: { status: 503, code: "SERVICE_UNAVAILABLE", message: "" } };
    },
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Start the prototype at Accueil" }));
  await waitFor(() =>
    expect(writes).toEqual([
      { path: `/api/v1/screens/${HOME}`, body: { starts: true }, match: '"1"' },
    ]),
  );
  expect(document.activeElement?.getAttribute("aria-label")).toBe(
    "Open Accueil, which leads to Panier",
  );
});

it("BRD-66: the map marks the screen whose links lead nowhere, beside its name", async () => {
  const broken = {
    ...LINKED,
    broken: ["profil.html", "aide.html"].map((path) => ({ from: CART, path })),
  };
  // Read with plain spaces, as the queries read a name.
  const said = t("boards.play.map.broken", { count: 2, paths: "profil.html, aide.html" });
  const sentence = said.replace(/\s/g, " ");
  play({ map: "1" }, "edit", broken);
  const card = await screen.findByRole("button", { name: /^Open Panier/ });
  // Its tooltip, loaded with the first of them, takes the mark's place.
  await waitFor(() =>
    expect(
      screen.getAllByLabelText(sentence).map((mark) => card.parentElement?.contains(mark)),
    ).toEqual([true]),
  );
});

it("PRO-13: what moves in a screen plays on its card while it is held, and on no other", async () => {
  const clipUrl = "https://screens.test/clips/panier.webm?v=1";
  play({ map: "1" }, "view", LINKED, {
    "GET /api/v1/boards/{id}/play": () => ({
      data: success({
        boardId: BOARD,
        pageId: PAGE,
        screens: [played(0), { ...played(1), clipUrl }, played(2)],
        flows: [],
        prototype: LINKED,
      }),
    }),
  });
  const user = userEvent.setup();
  const card = (title: string) => screen.findByRole("button", { name: RegExp(`^Open ${title}`) });
  const clips = () => [...document.querySelectorAll("video")].map((one) => one.getAttribute("src"));
  await user.hover(await card("Accueil"));
  expect(clips()).toEqual([]);
  await user.hover(await card("Panier"));
  expect(clips()).toEqual([clipUrl]);
  await user.unhover(await card("Panier"));
  expect(clips()).toEqual([]);
  (await card("Panier")).focus();
  await waitFor(() => expect(clips()).toEqual([clipUrl]));
});

it("the phone's board shows each screen's image from afar, its name in small grey text above it", () => {
  const b = board();
  b.page.screens = [
    place(0, { imageUrl: "https://store.test/a.png", imageAt: b.lastChangedAt }),
    place(1),
  ];
  renderWithProviders(
    <BoardPhone board={b} project={null} menuOpen={false} onMenu={() => {}} onLibrary={() => {}} />,
    {
      queryClient: cache(),
    },
  );
  const name = screen.getByText("Accueil");
  expect(name.className).toContain("text-muted-foreground");
  expect(name.className).toContain("type-caption");
  expect(document.querySelector('img[src="https://store.test/a.png"]')).not.toBeNull();
  expect(screen.getByText("Panier").className).toContain("text-muted-foreground");
});

const realBitmap = globalThis.createImageBitmap;
beforeEach(() => {
  globalThis.createImageBitmap = (async () => ({
    width: 1280,
    height: 640,
    close: () => {},
  })) as unknown as typeof createImageBitmap;
});
afterEach(() => {
  globalThis.createImageBitmap = realBitmap;
});

let placer: ReturnType<typeof usePlaceImage> | null = null;
function Placer({ store }: { store: PageStore }) {
  placer = usePlaceImage(BOARD, store);
  return <p>{placer.failure ?? "—"}</p>;
}

/** Whether a sentence is on the screen, its no-break spaces kept. */
const said = (sentence: string) => document.body.textContent?.includes(sentence) ?? false;

const png = (bytes = 64) => new File([new Uint8Array(bytes)], "logo.png", { type: "image/png" });

it("BRD-06: an image sent, then placed as an object of the page at its proportions, centred where it fell", async () => {
  installApi({
    "POST /api/v1/boards/{id}/files": () => ({
      data: success({ fileKey: "boards/o/f.png", url: "https://store.test/f.png" }),
    }),
  });
  const store = new MemoryPageStore(emptySnapshot(PAGE));
  renderWithProviders(<Placer store={store} />, { queryClient: cache() });
  await act(() => placer?.place([png()], { x: 1000, y: 500 }));
  const [node] = [...store.read().nodes.values()];
  expect(node && [node.kind, node.x, node.y, node.w, node.h]).toEqual([
    "object",
    680,
    340,
    640,
    320,
  ]);
  expect(node?.object).toEqual({
    kind: "image",
    fileKey: "boards/o/f.png",
    url: "https://store.test/f.png",
  });
});

it("BRD-06: twenty images dropped at once are all placed, in rows around the drop, one step to undo", async () => {
  let sent = 0;
  let atOnce = 0;
  let most = 0;
  installApi({
    "POST /api/v1/boards/{id}/files": async () => {
      most = Math.max(most, ++atOnce);
      await Bun.sleep(1);
      atOnce -= 1;
      sent += 1;
      return {
        data: success({ fileKey: `boards/o/${sent}.png`, url: "https://store.test/f.png" }),
      };
    },
  });
  const inner = new MemoryPageStore(emptySnapshot(PAGE));
  const store = new RecordingStore(inner, new History(PAGE));
  renderWithProviders(<Placer store={store} />, { queryClient: cache() });
  const files = Array.from({ length: 20 }, () => png());
  await act(() => placer?.place(files, { x: 1000, y: 500 }));
  const nodes = [...store.read().nodes.values()];
  expect([sent, nodes.length, most]).toEqual([20, 20, 3]);
  // Five across, four down, a gap between: no two over one another, their middle where they fell.
  expect(new Set(nodes.map(({ x }) => x)).size).toBe(5);
  expect(new Set(nodes.map(({ y }) => y)).size).toBe(4);
  const right = Math.max(...nodes.map(({ x, w }) => x + w));
  const bottom = Math.max(...nodes.map(({ y, h }) => y + h));
  expect((Math.min(...nodes.map(({ x }) => x)) + right) / 2).toBe(1000);
  expect((Math.min(...nodes.map(({ y }) => y)) + bottom) / 2).toBe(500);
  await store.undo();
  expect(store.read().nodes.size).toBe(0);
});

it("BRD-06: an image past what a person sends in a minute waits as it is asked, then is placed", async () => {
  let calls = 0;
  const keys = new Set<string | undefined>();
  installApi({
    "POST /api/v1/boards/{id}/files": (call) => {
      calls += 1;
      keys.add(call.headers?.["Idempotency-Key"]);
      return calls === 1
        ? { error: { status: 429, code: "RATE_LIMITED", message: "wait", retryAfterSeconds: 0 } }
        : { data: success({ fileKey: "boards/o/f.png", url: "https://store.test/f.png" }) };
    },
  });
  const store = new MemoryPageStore(emptySnapshot(PAGE));
  renderWithProviders(<Placer store={store} />, { queryClient: cache() });
  await act(() => placer?.place([png()], { x: 0, y: 0 }));
  expect([calls, keys.size, store.read().nodes.size]).toEqual([2, 1, 1]);
  expect(placer?.failure).toBeNull();
});

it("BRD-06: one file refused among several leaves the others placed, and is counted with its reason", async () => {
  installApi({
    "POST /api/v1/boards/{id}/files": () => ({
      data: success({ fileKey: "boards/o/f.png", url: "https://store.test/f.png" }),
    }),
  });
  const store = new MemoryPageStore(emptySnapshot(PAGE));
  renderWithProviders(<Placer store={store} />, { queryClient: cache() });
  const pdf = new File(["%PDF"], "brief.pdf", { type: "application/pdf" });
  await act(() => placer?.place([png(), pdf, png()], { x: 0, y: 0 }));
  expect(store.read().nodes.size).toBe(2);
  const reason = t("screens.errors.FILE_TYPE_REFUSED");
  expect(said(t("boards.board.filesRefused", { count: 1, reason }))).toBe(true);
  expect(placer?.sending).toBeNull();
});

it("BRD-06: says each refusal: a type, a size past 10 MB before sending, the organization's bounds", async () => {
  const calls = installApi({
    "POST /api/v1/boards/{id}/files": () => ({
      error: { status: 403, code: "ORGANIZATION_BOUNDS_REACHED", message: "bounds" },
    }),
  });
  const store = new MemoryPageStore(emptySnapshot(PAGE));
  renderWithProviders(<Placer store={store} />, { queryClient: cache() });
  await act(() =>
    placer?.place([new File(["%PDF"], "a.pdf", { type: "application/pdf" })], { x: 0, y: 0 }),
  );
  expect(said(t("screens.errors.FILE_TYPE_REFUSED"))).toBe(true);
  await act(() => placer?.place([png(10 * 1024 * 1024 + 1)], { x: 0, y: 0 }));
  expect(said(t("screens.errors.FILE_TOO_LARGE"))).toBe(true);
  expect(calls.filter((call) => call.route === "POST /api/v1/boards/{id}/files")).toEqual([]);
  await act(() => placer?.place([png()], { x: 0, y: 0 }));
  await waitFor(() => expect(said(t("screens.errors.ORGANIZATION_BOUNDS_REACHED"))).toBe(true));
  // MEM-15: its window says whom to call.
  expect(useFullOrganization.getState().about).toEqual({ organizationId: null });
  useFullOrganization.getState().reset();
  expect(store.read().nodes.size).toBe(0);
});

it("BRD-05: a screen is renamed by hand from its name, through its revision", async () => {
  const calls = installApi({
    "PATCH /api/v1/screens/{id}": (call) => ({
      data: success({ ...place(0), title: (call.body as { title: string }).title }) as never,
    }),
  });
  renderWithProviders(<RenameScreen screen={place(0)} onClose={() => {}} />, {
    queryClient: cache(),
  });
  const user = userEvent.setup();
  const field = await screen.findByLabelText(t("boards.board.renameScreen.name"));
  await user.clear(field);
  await user.type(field, "Panier vide");
  await user.click(screen.getByRole("button", { name: t("boards.board.renameScreen.submit") }));
  await waitFor(() =>
    expect(
      calls.filter((c) => c.route === "PATCH /api/v1/screens/{id}").map((c) => c.body),
    ).toEqual([{ title: "Panier vide" }]),
  );
  expect(calls.find((c) => c.route === "PATCH /api/v1/screens/{id}")?.headers?.["If-Match"]).toBe(
    '"1"',
  );
});
