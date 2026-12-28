import { expect, it } from "bun:test";
import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BoardControls } from "@/modules/boards/canvas/board-controls";
import { PIN_EVENT, type ToPin } from "@/modules/boards/components/board-events";
import { LibraryPanel } from "@/modules/boards/components/library-panel";
import { LibraryWall } from "@/modules/boards/components/library-wall";
import { pinChanges, pinnedOn } from "@/modules/boards/components/use-pin";
import type { NodeChange } from "@/modules/boards/engine/changes";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import { emptySnapshot } from "@/modules/boards/engine/page-store";
import { installApi, success } from "../../helpers/api";
import { signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const PAGE = "00000000-0000-4000-8000-0000000000c1";

const card = (id: string, more: Partial<LibraryCardDTO> = {}): LibraryCardDTO => ({
  id,
  title: `The page of ${id}`,
  site: id.charAt(0).toUpperCase() + id.slice(1),
  url: `https://${id}.example`,
  by: null,
  kinds: ["site"],
  types: ["landing"],
  device: "computer",
  style: [],
  colours: [],
  width: 1200,
  height: 750,
  keep: [{ id: "title", label: "the giant title", area: { x: 10, y: 10, w: 40, h: 20 } }],
  pictures: { small: "/s.webp", medium: `/${id}.webp`, large: "/l.webp", phone: null },
  data: null,
  ...more,
});
const FILE = { fileKey: "file-1", url: "/file-1" };

/** A page with one screen on it, and what was put there since. */
function page() {
  const store = new MemoryPageStore(emptySnapshot(PAGE));
  store.apply([
    {
      type: "node.create",
      node: {
        ...{ id: "zone", kind: "section", parentId: null, name: "Home", object: null },
        ...{ x: 0, y: 100, w: 1000, h: 800 },
      },
    },
  ]);
  const put = (one: LibraryCardDTO, at: { x: number; y: number } | null) => {
    const changes = pinChanges(store.read(), one, FILE, at);
    store.apply(changes);
    return changes;
  };
  const nodes = () => [...store.read().nodes.values()];
  return {
    store,
    put,
    section: () => nodes().filter(({ name }) => name === "References"),
    pictures: () => nodes().filter(({ object }) => object?.kind === "image"),
    credits: () => nodes().filter(({ object }) => object?.kind === "note"),
  };
}
const middle = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => ({
  x: x + w / 2,
  y: y + h / 2,
});

it("LIB-13: put by its button, a reference takes the next place in the page's section, its credit under it", () => {
  const on = page();
  on.put(card("bistrot"), null);
  on.put(card("armoire"), null);
  const [section] = on.section();
  const [first, second] = on.pictures();
  if (!section || !first || !second) throw new Error("not placed");
  expect(on.section()).toHaveLength(1);
  expect(section.x).toBeGreaterThan(1000);
  expect(second.x).toBeGreaterThan(first.x + first.w);
  for (const one of [...on.pictures(), ...on.credits()]) {
    expect(one.parentId).toBe(section.id);
    expect(one.x + one.w).toBeLessThanOrEqual(section.x + section.w);
    expect(one.y + one.h).toBeLessThanOrEqual(section.y + section.h);
  }
  expect(on.credits()[0]?.object).toMatchObject({
    text: "Bistrot\nhttps://bistrot.example",
    marks: [{ from: 8, to: 31, link: "https://bistrot.example" }],
  });
});

it("LIB-15: let go on the board, it lands under the pointer, alone, and moves nothing", () => {
  const on = page();
  on.put(card("bistrot"), null);
  const [before] = on.section();
  const at = { x: 3000, y: -400 };
  on.put(card("armoire"), at);
  const [, picture] = on.pictures();
  expect(picture && middle(picture)).toEqual(at);
  expect(picture?.parentId).toBeNull();
  expect(on.section()).toEqual(before ? [before] : []);
});

it("LIB-15: let go in a section, it is that section's, where it was let go, on another picture too", () => {
  const on = page();
  on.put(card("bistrot"), { x: 500, y: 500 });
  expect(on.pictures().map(({ parentId }) => parentId)).toEqual(["zone"]);
  on.put(card("armoire"), null);
  const [, first] = on.pictures();
  if (!first) throw new Error("not placed");
  on.put(card("carnet"), middle(first));
  const [, , second] = on.pictures();
  expect(second && middle(second)).toEqual(middle(first));
  expect(second?.parentId).toBe(first.parentId);
});

it("LIB-14: one on the page already is found by its credit, wherever it lies", () => {
  const on = page();
  const changes: NodeChange[] = on.put(card("bistrot"), { x: -3000, y: 0 });
  const drawn = changes.flatMap((one) =>
    one.type === "node.create" && one.node.kind === "object" ? [one.node.id] : [],
  );
  expect(pinnedOn(on.store.read(), card("bistrot")).sort()).toEqual(drawn.sort());
  expect(pinnedOn(on.store.read(), card("armoire"))).toEqual([]);
});

function library() {
  return installApi({
    "GET /api/v1/library": ({ params }) => ({
      data: success(
        params?.type === "dashboard" ? [card("carnet")] : [card("bistrot"), card("armoire")],
      ),
    }),
    "GET /api/v1/boards/{id}/outline": () => ({
      data: success({
        boardId: BOARD,
        projectId: BOARD,
        name: "Lund armchair",
        asOf: "2026-12-28T00:00:00.000Z",
        changes: {
          pages: [],
          screens: [],
          parts: [],
          assets: [],
          variables: false,
          removed: [],
        },
        screens: [],
        parts: [],
        variables: { path: "variables.css" as const, sha256: null },
        assets: [
          { path: "assets/chair.png", sha256: "0", size: 1, url: "/chair.png", used: true },
          { path: "assets/body.woff2", sha256: "0", size: 1, url: "/body.woff2", used: true },
        ],
      }),
    }),
  });
}

const engine = {
  focus: () => {},
  view: () => ({ x: 0, y: 0, zoom: 1 }),
  pageAt: ({ clientX: x, clientY: y }: { clientX: number; clientY: number }) => ({ x, y }),
} as unknown as BoardControls;

it("LIB-15, LIB-16: beside a board, it opens on what suits the board, and a picture's button puts it in the hand until the next press there", async () => {
  library();
  const pins: ToPin[] = [];
  const taken = (event: Event) => {
    event.preventDefault();
    const pin = (event as CustomEvent<ToPin>).detail;
    pins.push(pin);
    pin.done(true);
  };
  window.addEventListener(PIN_EVENT, taken);
  const closed: true[] = [];
  renderWithProviders(
    <LibraryPanel
      boardId={BOARD}
      name="Lund armchair"
      page={{ id: PAGE, name: "Home", nodes: [], screens: [] } as never}
      engine={engine}
      open
      onClose={() => closed.push(true)}
      onAddOwn={() => {}}
    />,
    { queryClient: signedInCache() },
  );
  const panel = await screen.findByRole("region", { name: t("boards.board.library.title") });
  const picture = await within(panel).findByRole("button", { name: "The page of bistrot" });
  expect(document.activeElement).toBe(within(panel).getByRole("searchbox"));
  // Whose it is, said in the card itself (LIB-10).
  const [site] = within(panel).getAllByRole("link");
  expect([site?.textContent, site?.getAttribute("href")]).toEqual([
    "Bistrot",
    "https://bistrot.example",
  ]);
  const [take] = within(panel).getAllByRole("button", { name: t("boards.board.library.take") });
  if (!take) throw new Error("nothing puts it on the board");
  const put = () => pins.map(({ one, at }) => [one.kind === "reference" && one.card.id, at]);
  const board = document.body.appendChild(document.createElement("div"));
  board.dataset.boardCanvas = "";
  document.elementFromPoint = () => board;
  const held = () => document.querySelector(".library-held");
  // Taken back by Escape, which closes nothing.
  await userEvent.click(take);
  expect(held()).not.toBeNull();
  await userEvent.keyboard("{Escape}");
  expect([put(), closed]).toEqual([[], []]);
  await userEvent.click(take);
  fireEvent.pointerMove(window, { clientX: 700, clientY: 300 });
  fireEvent.pointerDown(board, { clientX: 720, clientY: 320 });
  fireEvent.pointerUp(board, { clientX: 720, clientY: 320 });
  await new Promise((done) => setTimeout(done));
  expect(put()).toEqual([["bistrot", { x: 720, y: 320 }]]);
  // From the keyboard there is no place to say: it goes with the others.
  take.focus();
  await userEvent.keyboard("{Enter}");
  expect(put().at(-1)).toEqual(["bistrot", null]);
  board.remove();

  await userEvent.click(picture);
  expect(within(panel).getByText("The giant title")).not.toBeNull();
  expect(within(panel).getByRole("link", { name: "Bistrot" })).not.toBeNull();
  // Escape goes back to the pictures, then closes.
  await userEvent.keyboard("{Escape}");
  expect(await within(panel).findByRole("searchbox")).not.toBeNull();
  expect(closed).toHaveLength(0);
  await userEvent.click(within(panel).getByRole("searchbox"));
  await userEvent.keyboard("{Escape}");
  expect(closed).toHaveLength(1);
  window.removeEventListener(PIN_EVENT, taken);
});

it("LIB-16: words are asked as typed, a type and a device are asked with them, and Yours holds the project's images", async () => {
  const calls = library();
  renderWithProviders(<LibraryWall boardId={BOARD} about="Lund armchair Home" shown />, {
    queryClient: signedInCache(),
  });
  await screen.findByRole("button", { name: "The page of bistrot" });
  const asked = () =>
    calls.flatMap(({ route, params }) => (route === "GET /api/v1/library" ? [params] : []));
  expect(asked().at(-1)?.words).toBe("Lund armchair Home");
  await userEvent.type(screen.getByRole("searchbox"), "one quiet object");
  await waitFor(() => expect(asked().at(-1)?.words).toBe("one quiet object"));
  await userEvent.click(
    screen.getByRole("button", { name: t("common.references.types.dashboard") }),
  );
  await waitFor(() => expect(asked().at(-1)?.type).toBe("dashboard"));
  await userEvent.click(
    screen.getByRole("button", { name: t("boards.board.library.device.phone") }),
  );
  await waitFor(() => expect(asked().at(-1)).toMatchObject({ type: "dashboard", device: "phone" }));
  await userEvent.clear(screen.getByRole("searchbox"));
  await userEvent.click(screen.getByRole("button", { name: t("boards.board.library.family.own") }));
  expect(await screen.findByRole("button", { name: "chair.png" })).not.toBeNull();
  // A phone puts nothing on a board: no button says it would.
  expect(screen.queryByRole("button", { name: t("boards.board.library.take") })).toBeNull();
});
