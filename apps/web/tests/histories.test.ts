import { expect, it } from "bun:test";
import { clearClientState } from "@/lib/auth/client";
import { historyOf, RecordingStore } from "@/modules/boards/engine/history";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import { emptySnapshot } from "@/modules/boards/engine/page-store";
import { signedInCache } from "./helpers/fixtures";

/**
 * The boards' undo stacks live in memory beside the stores:
 * no step outlives its person, at sign-out or an account switch.
 */
it("clearClientState empties the histories of every page", async () => {
  const history = historyOf("board", "page");
  new RecordingStore(new MemoryPageStore(emptySnapshot("page")), history).apply([
    {
      type: "node.create",
      node: {
        id: "zone",
        kind: "zone",
        parentId: null,
        name: "Parcours",
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        object: null,
      },
    },
  ]);
  expect(historyOf("board", "page").canUndo).toBe(true);
  await clearClientState(signedInCache());
  expect(historyOf("board", "page").canUndo).toBe(false);
});

it("another board opened empties the last one's", () => {
  const history = historyOf("board-a", "page");
  new RecordingStore(new MemoryPageStore(emptySnapshot("page")), history).apply([
    {
      type: "node.create",
      node: {
        id: "zone",
        kind: "zone",
        parentId: null,
        name: "Parcours",
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        object: null,
      },
    },
  ]);
  historyOf("board-b", "other");
  expect(historyOf("board-a", "page").canUndo).toBe(false);
});
