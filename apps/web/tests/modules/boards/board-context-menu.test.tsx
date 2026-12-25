import { afterEach, beforeEach, expect, it } from "bun:test";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { BoardControls } from "@/modules/boards/canvas/board-controls";
import { BoardContextMenu } from "@/modules/boards/components/board-context-menu";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import { emptySnapshot } from "@/modules/boards/engine/page-store";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const says = (key: string) => t(`boards.board.objectMenu.${key}`);
const acts = { play: () => {}, comment: undefined, rename: () => {} };

const held = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const { ClipboardItem: item } = globalThis;
/** The test's DOM turns a promised file into its name; a browser waits for it. */
class Copied {
  readonly data: Record<string, Promise<Blob>>;
  constructor(data: Record<string, Promise<Blob>>) {
    this.data = data;
  }
}
let copied: string[] = [];
beforeEach(() => {
  copied = [];
  globalThis.ClipboardItem = Copied as unknown as typeof ClipboardItem;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      write: async ([one]: Copied[]) => {
        const words = await one?.data["text/plain"];
        copied.push((await words?.text()) ?? "");
      },
    },
  });
});
afterEach(() => {
  globalThis.ClipboardItem = item;
  if (held) Object.defineProperty(navigator, "clipboard", held);
  else Reflect.deleteProperty(navigator, "clipboard");
});

/** The board's menu, pressed on these. */
async function pressed(ids: readonly string[], svg: string | null) {
  const asked: unknown[] = [];
  let tell: Parameters<BoardControls["onMenu"]>[0] = () => {};
  const engine = {
    page: new MemoryPageStore(emptySnapshot("page")),
    anyLocked: false,
    focus: () => {},
    onMenu: (heard: typeof tell) => {
      tell = heard;
      return () => {};
    },
    svgOf: async (all: unknown) => {
      asked.push(all);
      return svg;
    },
  } as unknown as BoardControls;
  renderWithProviders(<BoardContextMenu engine={engine} acts={acts} />);
  act(() => tell({ x: 10, y: 10 }, ids));
  fireEvent.click(await screen.findByRole("menuitem", { name: says("copySvg") }));
  return asked;
}

it("BRD-52: what is pressed is copied as SVG, and said so", async () => {
  expect(await pressed(["a", "b"], "<svg></svg>")).toEqual([["a", "b"]]);
  await waitFor(() => expect(copied).toEqual(["<svg></svg>"]));
  expect(await screen.findByText(says("copySvgDone"))).toBeDefined();
});

it("BRD-52: nothing to copy leaves the clipboard as it was, and is said", async () => {
  await pressed(["a"], null);
  expect(await screen.findByText(says("copySvgRefused"))).toBeDefined();
  expect(copied).toEqual([]);
});
