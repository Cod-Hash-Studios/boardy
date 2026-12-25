import { describe, expect, it } from "bun:test";
import type { PageChange as WireChange } from "@app/data/modules/boards/hooks";
import type { BoardObject, PageDTO } from "@app/types/modules/boards/dto";
import { ApiPageStore, wireFacet } from "@/modules/boards/api-page-store";
import type { NodeDraft, PageChange } from "@/modules/boards/engine/changes";
import {
  HISTORY_BOUND,
  History,
  READ_WAIT_MS,
  RecordingStore,
  type Skip,
} from "@/modules/boards/engine/history";
import type { PageSnapshot } from "@/modules/boards/engine/page-store";

/**
 * Local undo and redo (BRD-21 to BRD-28): every page through `ApiPageStore`
 * and its reads through `fromPage`, as the board runs, never a memory page alone.
 */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PAGE = id(1);
const ZONE = id(2);
const SECTION = id(3);
const NOTE = id(4);
const SCREEN = id(5);
const OTHER = id(6);
const IMAGE = id(7);
const ZONE_B = id(8);

type NodeDTO = PageDTO["nodes"][number];
type ScreenDTO = PageDTO["screens"][number];

const nodeDTO = (over: Partial<NodeDTO> & Pick<NodeDTO, "id" | "kind">): NodeDTO => ({
  parentId: null,
  color: null,
  depth: 0,
  name: "",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  object: null,
  revision: 1,
  ...over,
});

const screenDTO = (over: Partial<ScreenDTO> & Pick<ScreenDTO, "id">): ScreenDTO => ({
  parentId: null,
  title: "Accueil",
  x: 0,
  y: 0,
  w: 390,
  h: 844,
  frameH: 844,
  drawnWarnings: [],
  faults: [],
  path: `${over.id}.html`,
  url: `https://screens.test/${over.id}.html`,
  imageUrl: null,
  clipUrl: null,
  stillUrl: null,
  thumbUrl: null,
  largeUrl: null,
  sharpUrl: null,
  far: null,
  imageAt: null,
  imageW: null,
  writtenAt: "2026-12-07T10:00:00.000Z",
  version: 1,
  writtenByAgent: false,
  revision: 1,
  ...over,
});

/** The page the tests open on: a zone holding a section and a screen, a note, a screen alone, an image. */
const opened = (): PageDTO => ({
  id: PAGE,
  boardId: id(99),
  name: "Maquettes",
  position: 0,
  revision: 1,
  nodes: [
    nodeDTO({ id: ZONE, kind: "zone", name: "Parcours", x: 0, y: 0, w: 2000, h: 2000 }),
    nodeDTO({
      id: SECTION,
      kind: "section",
      parentId: ZONE,
      depth: 1,
      name: "Achat",
      x: 100,
      y: 100,
      w: 900,
      h: 900,
    }),
    nodeDTO({ id: NOTE, kind: "object", x: 3000, y: 0, object: { kind: "note", text: "Bonjour" } }),
    nodeDTO({
      id: IMAGE,
      kind: "object",
      x: 3000,
      y: 500,
      w: 320,
      h: 240,
      object: { kind: "image", fileKey: "boards/b/files/a.png" },
    }),
  ],
  screens: [
    screenDTO({ id: SCREEN, parentId: SECTION, x: 200, y: 200 }),
    screenDTO({ id: OTHER, x: 4000, y: 0, title: "Panier" }),
  ],
  far: null,
});

/** What the server would answer read back: names trimmed, objects as stored, sides rounded. */
function readBack(snapshot: PageSnapshot, revision: number): PageDTO {
  return {
    id: snapshot.pageId,
    boardId: id(99),
    name: "Maquettes",
    position: 0,
    revision,
    nodes: [...snapshot.nodes.values()].map((n) =>
      nodeDTO({
        id: n.id,
        kind: n.kind,
        parentId: n.parentId,
        depth: n.depth,
        name: n.name.trim(),
        x: n.x,
        y: n.y,
        w: n.w,
        h: n.h,
        object: n.object,
        color: n.color ?? null,
      }),
    ),
    screens: [...snapshot.screens.values()].map((s) =>
      screenDTO({
        id: s.id,
        parentId: s.parentId,
        title: s.name,
        x: s.x,
        y: s.y,
        w: Math.round(s.w),
        h: s.h,
      }),
    ),
    far: null,
  };
}

function board(page: PageDTO = opened(), readWaitMs?: number) {
  const sent: WireChange[][] = [];
  const api = new ApiPageStore(page, (...changes) => void sent.push(changes));
  const history = new History(PAGE, wireFacet, readWaitMs);
  const said: ("undoSkipped" | "imageGone")[] = [];
  const skips: Skip[][] = [];
  const ended: string[] = [];
  history.onSaid = (one) => {
    said.push(one.kind === "skipped" ? "undoSkipped" : "imageGone");
    if (one.kind === "skipped") skips.push([...one.skips]);
  };
  history.onEnded = (entry) => void ended.push(entry);
  const store = new RecordingStore(api, history);
  let revision = page.revision;
  return {
    api,
    store,
    history,
    sent,
    said,
    skips,
    ended,
    /** The page read again, as the server holds it now. */
    reread: (change?: (dto: PageDTO) => PageDTO) => {
      revision++;
      const dto = readBack(api.read(), revision);
      api.replace(change ? change(dto) : dto);
    },
    /** Another person's change, read from the server. */
    theirs: (change: (dto: PageDTO) => PageDTO) => {
      revision++;
      api.replace(change(readBack(api.read(), revision)));
    },
    node: (nodeId: string) => api.read().nodes.get(nodeId),
    screen: (screenId: string) => api.read().screens.get(screenId),
  };
}

const moveNode = (nodes: NodeDTO[], nodeId: string, x: number, y: number) =>
  nodes.map((n) => (n.id === nodeId ? { ...n, x, y } : n));
const moveScreen = (screens: ScreenDTO[], screenId: string, x: number, y: number) =>
  screens.map((s) => (s.id === screenId ? { ...s, x, y } : s));

const note = (nodeId: string, x: number): NodeDraft => ({
  id: nodeId,
  kind: "object",
  parentId: null,
  name: "",
  x,
  y: 0,
  w: 100,
  h: 60,
  object: { kind: "shape", shape: "rectangle" },
});

const drawn = (text: string): BoardObject => ({ kind: "note", text });

const place = (b: ReturnType<typeof board>, ids: string[]) =>
  ids.map((one) => {
    const at = b.node(one) ?? b.screen(one);
    return [one, at?.x, at?.y];
  });

describe("BRD-21, BRD-22: each gesture undone to the page before it, redone to the page after", () => {
  const cases: { name: string; gesture: PageChange[]; ids: string[] }[] = [
    {
      name: "a zone moved",
      gesture: [{ type: "node.move", id: ZONE_B, x: 500, y: 40 }],
      ids: [ZONE_B],
    },
    {
      name: "a note resized",
      gesture: [{ type: "node.resize", id: NOTE, x: 3010, y: 5, w: 180, h: 90 }],
      ids: [NOTE],
    },
    {
      name: "a screen moved",
      gesture: [{ type: "screen.move", id: OTHER, x: 4100, y: 80 }],
      ids: [OTHER],
    },
    {
      name: "a screen resized by its width, a fraction the wire rounds",
      gesture: [{ type: "screen.resize", id: OTHER, x: 4000, y: 0, w: 1440.4, h: 844 }],
      ids: [OTHER],
    },
    {
      name: "an object created",
      gesture: [{ type: "node.create", node: note(id(20), 6000) }],
      ids: [id(20)],
    },
    { name: "an object deleted", gesture: [{ type: "node.remove", id: NOTE }], ids: [NOTE] },
    {
      name: "a zone renamed",
      gesture: [{ type: "node.rename", id: ZONE, name: "Tunnel" }],
      ids: [ZONE],
    },
    {
      name: "a zone given a colour of its own",
      gesture: [{ type: "node.recolor", id: ZONE, color: "#e5484d" }],
      ids: [ZONE],
    },
    {
      name: "a note redrawn",
      gesture: [{ type: "node.redraw", id: NOTE, object: drawn("Bonsoir") }],
      ids: [NOTE],
    },
    {
      name: "a section moved into another zone",
      gesture: [
        { type: "node.move", id: SECTION, x: 5100, y: 100 },
        { type: "node.reparent", id: SECTION, parentId: ZONE_B },
      ],
      ids: [SECTION],
    },
    {
      name: "a screen dropped out of its section",
      gesture: [
        { type: "screen.move", id: SCREEN, x: 2500, y: 200 },
        { type: "screen.reparent", id: SCREEN, parentId: null },
      ],
      ids: [SCREEN],
    },
  ];
  const withZoneB = (): PageDTO => {
    const page = opened();
    return {
      ...page,
      nodes: [
        ...page.nodes,
        nodeDTO({ id: ZONE_B, kind: "zone", name: "Autre", x: 5000, y: 0, w: 2000, h: 2000 }),
      ],
    };
  };
  for (const { name, gesture, ids } of cases) {
    it(`${name}, read back through fromPage, still undoes and redoes`, async () => {
      const b = board(withZoneB());
      const before = readBack(b.api.read(), 0);
      b.store.apply(gesture);
      const after = readBack(b.api.read(), 0);
      b.reread();
      expect(b.history.canUndo).toBe(true);
      await b.store.undo();
      expect(b.said).toEqual([]);
      b.reread();
      const undone = readBack(b.api.read(), 0);
      expect(pick(undone, ids)).toEqual(pick(before, ids));
      expect(b.history.canRedo).toBe(true);
      await b.store.redo();
      expect(pick(readBack(b.api.read(), 0), ids)).toEqual(pick(after, ids));
      expect(b.said).toEqual([]);
    });
  }

  it("a name with a trailing space, read back: still undoes", async () => {
    const b = board();
    b.store.apply([{ type: "node.rename", id: ZONE, name: "Tunnel " }]);
    b.reread();
    expect(b.node(ZONE)?.name).toBe("Tunnel");
    await b.store.undo();
    expect(b.node(ZONE)?.name).toBe("Parcours");
    expect(b.said).toEqual([]);
  });

  it("a zone deleted comes back with what it held, by the batch's restore", async () => {
    const b = board();
    b.store.apply([
      { type: "node.remove", id: ZONE },
      { type: "node.remove", id: SECTION },
    ]);
    expect(b.node(SECTION)).toBeUndefined();
    expect(b.screen(SCREEN)).toBeUndefined();
    await b.store.undo();
    expect(b.node(ZONE)?.name).toBe("Parcours");
    expect(b.node(SECTION)?.parentId).toBe(ZONE);
    expect(b.screen(SCREEN)?.parentId).toBe(SECTION);
    expect(b.sent.at(-1)).toEqual([{ op: "restore", id: ZONE }]);
  });

  it("a zone drawn around a screen is undone by a remove that releases it to the page", async () => {
    const b = board();
    const drawnZone = id(30);
    b.store.apply([
      {
        type: "node.create",
        node: {
          ...note(drawnZone, 3900),
          kind: "zone",
          name: "Zone",
          w: 900,
          h: 900,
          object: null,
        },
      },
      { type: "screen.reparent", id: OTHER, parentId: drawnZone },
    ]);
    b.reread();
    await b.store.undo();
    expect(b.node(drawnZone)).toBeUndefined();
    expect(b.screen(OTHER)?.parentId).toBeNull();
    expect(b.sent.at(-1)).toContainEqual({ op: "remove", id: drawnZone, release: true });
  });

  it("a zone drawn around a screen: undone, redone, the screen back in it, nothing said", async () => {
    const b = board();
    const drawnZone = id(30);
    b.store.apply([
      {
        type: "node.create",
        node: {
          ...note(drawnZone, 3900),
          kind: "zone",
          name: "Zone",
          w: 900,
          h: 900,
          object: null,
        },
      },
      { type: "screen.reparent", id: OTHER, parentId: drawnZone },
    ]);
    await b.store.undo();
    expect(b.node(drawnZone)).toBeUndefined();
    await b.store.redo();
    expect(b.node(drawnZone)?.name).toBe("Zone");
    expect(b.screen(OTHER)?.parentId).toBe(drawnZone);
    expect(b.said).toEqual([]);
    // The zone back from the archives first, then the screen into it.
    expect(b.sent.at(-1)?.[0]).toEqual({ op: "restore", id: drawnZone });
  });

  it("a note I moved, its text changed by another since: my move still undoes, their text kept", async () => {
    const b = board();
    // As the engine's commit hands a move: the move, and a redraw of the drawing it already holds.
    b.store.apply([
      { type: "node.move", id: NOTE, x: 3200, y: 0 },
      { type: "node.redraw", id: NOTE, object: drawn("Bonjour") },
    ]);
    b.reread();
    b.theirs((dto) => ({
      ...dto,
      nodes: dto.nodes.map((n) =>
        n.id === NOTE ? { ...n, object: { kind: "note", text: "Leur texte" } } : n,
      ),
    }));
    await b.store.undo();
    expect(b.node(NOTE)?.x).toBe(3000);
    expect(b.node(NOTE)?.object).toEqual({ kind: "note", text: "Leur texte" });
    expect(b.said).toEqual([]);
  });

  it("a new gesture empties redo", async () => {
    const b = board();
    b.store.apply([{ type: "node.move", id: ZONE, x: 10, y: 10 }]);
    await b.store.undo();
    expect(b.history.canRedo).toBe(true);
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4100, y: 0 }]);
    expect(b.history.canRedo).toBe(false);
  });

  it("an undo then a redo then an undo, many times, ends where it began", async () => {
    const b = board();
    b.store.apply([{ type: "node.move", id: ZONE, x: 10, y: 10 }]);
    for (let round = 0; round < 5; round++) {
      await b.store.undo();
      b.reread();
      expect(place(b, [ZONE])).toEqual([[ZONE, 0, 0]]);
      await b.store.redo();
      b.reread();
      expect(place(b, [ZONE])).toEqual([[ZONE, 10, 10]]);
    }
    expect(b.said).toEqual([]);
  });
});

const pick = (page: PageDTO, ids: string[]) =>
  ids.map(
    (one) =>
      page.nodes.find((n) => n.id === one) ?? page.screens.find((s) => s.id === one) ?? "absent",
  );

describe("BRD-25: the stack's bounds", () => {
  it(`keeps the last ${HISTORY_BOUND} gestures of the page: the next drops the oldest`, async () => {
    const b = board();
    for (let n = 1; n <= HISTORY_BOUND + 1; n++)
      b.store.apply([{ type: "screen.move", id: OTHER, x: 4000 + n, y: 0 }]);
    for (let n = 0; n < HISTORY_BOUND; n++) await b.store.undo();
    // The first move (to 4001) was forgotten: the page stays where it took the screen.
    expect(b.screen(OTHER)?.x).toBe(4001);
    expect(b.history.canUndo).toBe(false);
  });

  it("one batch is one step, however many things it moved", async () => {
    const b = board();
    b.store.apply([
      { type: "node.move", id: ZONE, x: 50, y: 0 },
      { type: "node.move", id: SECTION, x: 150, y: 100 },
      { type: "screen.move", id: SCREEN, x: 250, y: 200 },
    ]);
    await b.store.undo();
    expect(place(b, [ZONE, SECTION, SCREEN])).toEqual([
      [ZONE, 0, 0],
      [SECTION, 100, 100],
      [SCREEN, 200, 200],
    ]);
    expect(b.history.canUndo).toBe(false);
  });
});

describe("BRD-23: what another changed since is left as it is", () => {
  it("skips a step moved by another, undoes the rest, and says so once", async () => {
    const b = board();
    b.store.apply([
      { type: "screen.move", id: OTHER, x: 4100, y: 0 },
      { type: "node.move", id: NOTE, x: 3100, y: 0 },
    ]);
    b.theirs((dto) => ({ ...dto, screens: moveScreen(dto.screens, OTHER, 4200, 300) }));
    await b.store.undo();
    expect(place(b, [OTHER, NOTE])).toEqual([
      [OTHER, 4200, 300],
      [NOTE, 3000, 0],
    ]);
    expect(b.said).toEqual(["undoSkipped"]);
    // Named by what it touched, the screen, still on the page.
    expect(b.skips).toEqual([[{ label: { name: "Panier", kind: "screen" }, gone: false }]]);
    // The entry left the stack all the same: the next press goes on to the gesture before.
    expect(b.history.canUndo).toBe(false);
  });

  it("skips a step resized by another", async () => {
    const b = board();
    b.store.apply([{ type: "node.resize", id: NOTE, x: 3000, y: 0, w: 200, h: 200 }]);
    b.theirs((dto) => ({
      ...dto,
      nodes: dto.nodes.map((n) => (n.id === NOTE ? { ...n, w: 300 } : n)),
    }));
    await b.store.undo();
    expect(b.node(NOTE)?.w).toBe(300);
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it("skips a rename another renamed again, and keeps their name on a move undone", async () => {
    const b = board();
    b.store.apply([{ type: "node.rename", id: ZONE, name: "Tunnel" }]);
    b.store.apply([{ type: "node.move", id: ZONE, x: 40, y: 40 }]);
    b.theirs((dto) => ({
      ...dto,
      nodes: dto.nodes.map((n) => (n.id === ZONE ? { ...n, name: "Le leur" } : n)),
    }));
    await b.store.undo();
    // My move undone: their name kept, since a move never writes a name.
    expect(place(b, [ZONE])).toEqual([[ZONE, 0, 0]]);
    expect(b.node(ZONE)?.name).toBe("Le leur");
    await b.store.undo();
    expect(b.node(ZONE)?.name).toBe("Le leur");
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it("skips what I made and another deleted", async () => {
    const b = board();
    b.store.apply([{ type: "node.create", node: note(id(20), 6000) }]);
    b.theirs((dto) => ({ ...dto, nodes: dto.nodes.filter((n) => n.id !== id(20)) }));
    await b.store.undo();
    expect(b.said).toEqual(["undoSkipped"]);
    // A shape with no name: its kind, and it is gone.
    expect(b.skips).toEqual([[{ label: { name: "", kind: "shape" }, gone: true }]]);
    expect(b.sent).toHaveLength(1);
  });

  it("skips a zone I drew that another filled", async () => {
    const b = board();
    const drawnZone = id(30);
    b.store.apply([
      {
        type: "node.create",
        node: {
          ...note(drawnZone, 3900),
          kind: "zone",
          name: "Zone",
          w: 900,
          h: 900,
          object: null,
        },
      },
    ]);
    b.theirs((dto) => ({
      ...dto,
      screens: dto.screens.map((s) => (s.id === OTHER ? { ...s, parentId: drawnZone } : s)),
    }));
    await b.store.undo();
    expect(b.skips).toEqual([[{ label: { name: "Zone", kind: "zone" }, gone: false }]]);
    expect(b.node(drawnZone)).toBeDefined();
    expect(b.screen(OTHER)?.parentId).toBe(drawnZone);
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it("a screen's height changed by its drawing does not skip its resize", async () => {
    const b = board();
    b.store.apply([{ type: "screen.resize", id: OTHER, x: 4000, y: 0, w: 1440, h: 844 }]);
    b.theirs((dto) => ({
      ...dto,
      screens: dto.screens.map((s) => (s.id === OTHER ? { ...s, h: 3200 } : s)),
    }));
    await b.store.undo();
    expect(b.screen(OTHER)?.w).toBe(390);
    expect(b.said).toEqual([]);
  });

  it("a step pushed by the reflow: my resize re-lays the page and pushes a screen I moved before", async () => {
    const b = board();
    b.store.apply([{ type: "screen.move", id: SCREEN, x: 200, y: 1200 }]);
    b.store.apply([{ type: "screen.resize", id: OTHER, x: 4000, y: 0, w: 1440, h: 844 }]);
    // Drawn at its new width, it grew and the page below it was laid again.
    b.theirs((dto) => ({
      ...dto,
      screens: moveScreen(dto.screens, SCREEN, 200, 1800).map((s) =>
        s.id === OTHER ? { ...s, h: 2400 } : s,
      ),
    }));
    await b.store.undo();
    expect(b.screen(OTHER)?.w).toBe(390);
    expect(b.said).toEqual([]);
    await b.store.undo();
    expect(place(b, [SCREEN])).toEqual([[SCREEN, 200, 1800]]);
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it("a zone moved back with a screen another moved inside it: their move kept, mine undone", async () => {
    const b = board();
    b.store.apply([
      { type: "node.move", id: ZONE, x: 100, y: 0 },
      { type: "node.move", id: SECTION, x: 200, y: 100 },
      { type: "screen.move", id: SCREEN, x: 300, y: 200 },
    ]);
    b.theirs((dto) => ({ ...dto, screens: moveScreen(dto.screens, SCREEN, 700, 700) }));
    await b.store.undo();
    expect(place(b, [ZONE, SECTION])).toEqual([
      [ZONE, 0, 0],
      [SECTION, 100, 100],
    ]);
    // The screen's own step skipped: the server's shift takes it back with its zone, by as much.
    expect(b.sent.at(-1)).not.toContainEqual(
      expect.objectContaining({ op: "moveScreen", id: SCREEN }),
    );
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it("my child moved out of a section another deleted, undone: skipped", async () => {
    const b = board();
    b.store.apply([
      { type: "screen.move", id: SCREEN, x: 2500, y: 200 },
      { type: "screen.reparent", id: SCREEN, parentId: null },
    ]);
    b.theirs((dto) => ({ ...dto, nodes: dto.nodes.filter((n) => n.id !== SECTION) }));
    await b.store.undo();
    expect(b.screen(SCREEN)?.parentId).toBeNull();
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it("my child moved into a section another deleted, undone: skipped, it went with it", async () => {
    const b = board();
    b.store.apply([
      { type: "screen.move", id: OTHER, x: 300, y: 300 },
      { type: "screen.reparent", id: OTHER, parentId: SECTION },
    ]);
    b.theirs((dto) => ({
      ...dto,
      nodes: dto.nodes.filter((n) => n.id !== SECTION),
      screens: dto.screens.filter((s) => s.parentId !== SECTION),
    }));
    await b.store.undo();
    expect(b.screen(OTHER)).toBeUndefined();
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it("a step on an object another holds in a drag: skipped", async () => {
    const b = board();
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4100, y: 0 }]);
    await b.store.undo(undefined, () => new Set([OTHER]));
    expect(b.screen(OTHER)?.x).toBe(4100);
    expect(b.said).toEqual(["undoSkipped"]);
  });
});

describe("BRD-23: judged on the freshest page the tab knows", () => {
  it("a read held back by a waiting save still judges", async () => {
    const b = board();
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4100, y: 0 }]);
    // That batch answered; a later one of mine still waits.
    b.history.settle();
    b.store.apply([{ type: "node.move", id: NOTE, x: 3100, y: 0 }]);
    // The editor holds the read back from the store while it waits, and hands it to the history:
    // another moved my screen since, and the read lacks my waiting move.
    const held = readBack(b.api.read(), 5);
    b.history.heard(
      fromDTO({
        ...held,
        nodes: moveNode(held.nodes, NOTE, 3000, 0),
        screens: moveScreen(held.screens, OTHER, 4500, 900),
      }),
    );
    await b.store.undo();
    expect(b.node(NOTE)?.x).toBe(3000);
    expect(b.said).toEqual([]);
    await b.store.undo();
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it("a read held back without my pending move: the move still undoes", async () => {
    const b = board();
    const older = readBack(b.api.read(), 5);
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4100, y: 0 }]);
    b.history.heard(fromDTO(older));
    await b.store.undo();
    expect(b.screen(OTHER)?.x).toBe(4000);
    expect(b.said).toEqual([]);
  });

  it("an undo waits for a read in flight, then judges on it", async () => {
    const b = board();
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4100, y: 0 }]);
    b.history.fetching(true);
    let done = false;
    const undone = b.store.undo().then(() => {
      done = true;
    });
    await Bun.sleep(20);
    expect(done).toBe(false);
    b.theirs((dto) => ({ ...dto, screens: moveScreen(dto.screens, OTHER, 4500, 900) }));
    b.history.fetching(false);
    await undone;
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it(`waits for a read in flight a bounded time (${READ_WAIT_MS} ms on the board)`, async () => {
    const b = board(opened(), 60);
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4100, y: 0 }]);
    b.history.fetching(true);
    const started = performance.now();
    await b.store.undo();
    expect(performance.now() - started).toBeGreaterThanOrEqual(50);
    expect(performance.now() - started).toBeLessThan(500);
    expect(b.screen(OTHER)?.x).toBe(4000);
  });
});

describe("undo()'s promise", () => {
  it("presses queue in order: a second waits for the first", async () => {
    const b = board();
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4100, y: 0 }]);
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4200, y: 0 }]);
    b.history.fetching(true);
    const first = b.store.undo();
    const second = b.store.undo();
    b.history.fetching(false);
    await Promise.all([first, second]);
    expect(b.screen(OTHER)?.x).toBe(4000);
    expect(b.sent.slice(-2)).toEqual([
      [{ op: "moveScreen", id: OTHER, x: 4100, y: 0 }],
      [{ op: "moveScreen", id: OTHER, x: 4000, y: 0 }],
    ]);
  });

  it("a gesture during the wait cancels the undo still pending", async () => {
    const b = board();
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4100, y: 0 }]);
    b.history.fetching(true);
    const pending = b.store.undo();
    b.store.apply([{ type: "node.move", id: NOTE, x: 3300, y: 0 }]);
    b.history.fetching(false);
    await pending;
    expect(b.screen(OTHER)?.x).toBe(4100);
    expect(b.node(NOTE)?.x).toBe(3300);
  });

  it("leaving the page drops it", async () => {
    const b = board();
    b.store.apply([{ type: "screen.move", id: OTHER, x: 4100, y: 0 }]);
    b.history.fetching(true);
    const pending = b.store.undo();
    b.history.leave();
    b.history.fetching(false);
    await pending;
    expect(b.screen(OTHER)?.x).toBe(4100);
    // The page's steps stay for when it is opened again (BRD-25).
    expect(b.history.canUndo).toBe(true);
  });
});

describe("BRD-24: the others' writes never reach my stack", () => {
  it("a receive and a replace never record", () => {
    const b = board();
    b.theirs((dto) => ({ ...dto, nodes: moveNode(dto.nodes, ZONE, 900, 900) }));
    b.api.receive({ ...readBack(b.api.read(), 50), nodes: moveNode(opened().nodes, NOTE, 1, 1) });
    expect(b.history.canUndo).toBe(false);
    expect(b.history.canRedo).toBe(false);
  });
});

describe("the server's answer to an undo", () => {
  it("an undo whose server answer skips a change: its redo entry skips", async () => {
    const b = board();
    b.store.apply([{ type: "node.move", id: NOTE, x: 3100, y: 0 }]);
    await b.store.undo();
    // The server passed it over (a cycle, a level too deep): the page read again shows it unmoved.
    b.history.answered([{ id: NOTE, reason: "cycle" }]);
    expect(b.said).toEqual(["undoSkipped"]);
    b.theirs((dto) => ({ ...dto, nodes: moveNode(dto.nodes, NOTE, 3100, 0) }));
    await b.store.redo();
    expect(b.said).toEqual(["undoSkipped", "undoSkipped"]);
  });

  it("a skip belongs to one sentence: an undo's step set aside `changed` is the set-aside sentence's, any other the undo's", async () => {
    const b = board();
    b.store.apply([{ type: "node.move", id: NOTE, x: 3100, y: 0 }]);
    await b.store.undo();
    // The set-aside sentence asks, before the history reads the answer, which steps are an undo's.
    expect(b.history.undoes(NOTE)).toBe(true);
    expect(b.history.undoes(ZONE)).toBe(false);
    b.history.answered([{ id: NOTE, reason: "changed" }]);
    expect(b.said).toEqual([]);
    b.store.apply([{ type: "node.move", id: NOTE, x: 3200, y: 0 }]);
    await b.store.undo();
    b.history.answered([{ id: NOTE, reason: "gone" }]);
    expect(b.said).toEqual(["undoSkipped"]);
  });

  it("a restore skipped `gone` with its node on the page says nothing", async () => {
    const b = board();
    b.store.apply([{ type: "node.remove", id: ZONE }]);
    await b.store.undo();
    // The answer lost and the batch sent again: the second finds no entry, the zone is back.
    b.history.answered([{ id: ZONE, reason: "gone" }]);
    b.reread();
    expect(b.said).toEqual([]);
  });

  it("a restore skipped `gone` with its node not on the page is said", async () => {
    const b = board();
    b.store.apply([{ type: "node.remove", id: ZONE }]);
    await b.store.undo();
    b.history.answered([{ id: ZONE, reason: "gone" }]);
    b.theirs((dto) => ({
      ...dto,
      nodes: dto.nodes.filter((n) => n.id !== ZONE && n.parentId !== ZONE),
    }));
    expect(b.said).toEqual(["undoSkipped"]);
  });
});

describe("BRD-28: an image removed, and its « Annuler »", () => {
  it("writes the image back under its id, with its file, as it was", async () => {
    const b = board();
    const before = b.node(IMAGE);
    b.store.apply([{ type: "node.remove", id: IMAGE }]);
    expect(b.history.top()?.images).toBe(1);
    await b.store.undo(b.history.top()?.id);
    expect(b.node(IMAGE)).toEqual(before);
    expect(b.sent.at(-1)).toEqual([
      expect.objectContaining({
        op: "create",
        id: IMAGE,
        object: { kind: "image", fileKey: "boards/b/files/a.png" },
      }),
    ]);
  });

  it("an image past its 24 hours, answered `gone`: said with imageGone", async () => {
    const b = board();
    b.store.apply([{ type: "node.remove", id: IMAGE }]);
    await b.store.undo();
    b.history.answered([{ id: IMAGE, reason: "gone" }]);
    expect(b.said).toEqual(["imageGone"]);
  });

  it("undoes its own removal even after other gestures, out of order", async () => {
    const b = board();
    b.store.apply([{ type: "node.remove", id: IMAGE }]);
    const removal = b.history.top()?.id;
    b.store.apply([{ type: "node.move", id: ZONE, x: 500, y: 600 }]);
    await b.store.undo(removal);
    expect(b.node(IMAGE)).toBeDefined();
    expect(place(b, [ZONE])).toEqual([[ZONE, 500, 600]]);
    // The move stays on the stack, the next ⌘Z's.
    await b.store.undo();
    expect(place(b, [ZONE])).toEqual([[ZONE, 0, 0]]);
  });

  it("puts back exactly what the removal took, nothing else", async () => {
    const page = opened();
    const second = id(21);
    const b = board({
      ...page,
      nodes: [
        ...page.nodes,
        nodeDTO({ id: second, kind: "object", x: 3500, object: { kind: "image", fileKey: "k2" } }),
      ],
    });
    b.store.apply([{ type: "node.remove", id: IMAGE }]);
    b.store.apply([{ type: "node.remove", id: second }]);
    await b.store.undo(b.history.top()?.id);
    expect(b.node(second)).toBeDefined();
    expect(b.node(IMAGE)).toBeUndefined();
  });

  it("counts the images alone: a zone removed with an image keeps its own archive path", () => {
    const b = board();
    b.store.apply([
      { type: "node.remove", id: ZONE },
      { type: "node.remove", id: IMAGE },
    ]);
    expect(b.history.top()?.images).toBe(1);
  });

  it("ends the toast once one of its objects is on the page again by another way", () => {
    const b = board();
    b.store.apply([{ type: "node.remove", id: IMAGE }]);
    const removal = b.history.top()?.id ?? "";
    b.theirs((dto) => ({
      ...dto,
      nodes: [
        ...dto.nodes,
        nodeDTO({ id: IMAGE, kind: "object", object: { kind: "image", fileKey: "x" } }),
      ],
    }));
    b.history.seen(b.api.read());
    expect(b.ended).toEqual([removal]);
  });

  it("ends the toast when its entry leaves the stack: undone, or dropped at the bound", async () => {
    const b = board();
    b.store.apply([{ type: "node.remove", id: IMAGE }]);
    const removal = b.history.top()?.id ?? "";
    await b.store.undo();
    expect(b.ended).toEqual([removal]);
    const c = board();
    c.store.apply([{ type: "node.remove", id: IMAGE }]);
    const dropped = c.history.top()?.id ?? "";
    for (let n = 1; n <= HISTORY_BOUND; n++)
      c.store.apply([{ type: "screen.move", id: OTHER, x: 4000 + n, y: 0 }]);
    expect(c.ended).toEqual([dropped]);
  });

  it("ends every toast when the page is left, its steps kept", () => {
    const b = board();
    b.store.apply([{ type: "node.remove", id: IMAGE }]);
    const removal = b.history.top()?.id ?? "";
    b.history.leave();
    expect(b.ended).toEqual([removal]);
    expect(b.history.canUndo).toBe(true);
  });
});

/** A read as the history hears it from the editor. */
function fromDTO(page: PageDTO): PageSnapshot {
  return new ApiPageStore(page, () => {}).read();
}

describe("what a drawing, a section and a screen carry, undone and redone", () => {
  it("puts a drawing back in the section it left, at its place", async () => {
    const b = board();
    b.store.apply([
      { type: "node.reparent", id: NOTE, parentId: SECTION },
      { type: "node.move", id: NOTE, x: 300, y: 300 },
    ]);
    expect(b.sent[0]).toEqual([
      { op: "move", id: NOTE, x: 300, y: 300 },
      { op: "reparent", id: NOTE, parentId: SECTION, x: 300, y: 300 },
    ]);
    b.reread();
    await b.store.undo();
    expect(b.node(NOTE)).toMatchObject({ parentId: null, depth: 0, x: 3000, y: 0 });
    b.reread();
    await b.store.redo();
    expect(b.node(NOTE)).toMatchObject({ parentId: SECTION, x: 300, y: 300 });
    expect(b.said).toEqual([]);
  });

  it("takes back a lock and leaves the layer another gave meanwhile", async () => {
    const b = board();
    b.store.apply([
      { type: "node.hold", id: ZONE, locked: true },
      { type: "screen.hold", id: SCREEN, locked: true, group: ["g"] },
    ]);
    expect(b.sent[0]).toEqual([
      { op: "hold", id: ZONE, locked: true },
      { op: "holdScreen", id: SCREEN, locked: true, group: ["g"] },
    ]);
    b.api.apply([
      { type: "node.hold", id: ZONE, layer: 3 },
      { type: "screen.hold", id: SCREEN, layer: 2 },
    ]);
    await b.store.undo();
    expect(b.sent.at(-1)).toEqual([
      { op: "holdScreen", id: SCREEN, group: null, locked: null },
      { op: "hold", id: ZONE, locked: null },
    ]);
    const { group, locked, layer } = b.screen(SCREEN) ?? {};
    expect([group, locked, layer]).toEqual([undefined, undefined, 2]);
    expect([b.node(ZONE)?.locked, b.node(ZONE)?.layer]).toEqual([undefined, 3]);
    await b.store.redo();
    expect([b.node(ZONE)?.locked, b.screen(SCREEN)?.group]).toEqual([true, ["g"]]);
  });

  it("leaves a lock another took off since", async () => {
    const b = board();
    b.store.apply([{ type: "node.hold", id: ZONE, layer: 1 }]);
    b.api.apply([{ type: "node.hold", id: ZONE, layer: 7 }]);
    await b.store.undo();
    expect([b.node(ZONE)?.layer, b.said]).toEqual([7, ["undoSkipped"]]);
  });

  it("brings a section made with what it holds back whole, each part asked of the server", async () => {
    const b = board();
    const made = { name: "", x: 0, y: 3000, w: 500, h: 500, object: null };
    b.store.apply([
      { type: "node.create", node: { ...made, id: id(20), kind: "zone", parentId: null } },
      { type: "node.create", node: { ...made, id: id(21), kind: "section", parentId: id(20) } },
      {
        type: "node.create",
        node: { ...note(id(22), 10), y: 3010, parentId: id(21) },
      },
    ]);
    await b.store.undo();
    expect([20, 21, 22].some((n) => b.node(id(n)) !== undefined)).toBe(false);
    b.reread();
    await b.store.redo();
    // Removed one by one, none is in the archive of what held it.
    expect(b.sent.at(-1)?.map((one) => [one.op, one.id])).toEqual([
      ["restore", id(20)],
      ["restore", id(21)],
      ["create", id(22)],
    ]);
    expect([b.node(id(21))?.parentId, b.node(id(22))?.parentId]).toEqual([id(20), id(21)]);
  });

  it("undoes an image's angle, whatever its address since", async () => {
    const b = board();
    const image = b.node(IMAGE)?.object;
    if (image?.kind !== "image") throw new Error("no image");
    b.store.apply([{ type: "node.redraw", id: IMAGE, object: { ...image, angle: 30 } }]);
    b.theirs((dto) => ({
      ...dto,
      nodes: dto.nodes.map((n) =>
        n.id === IMAGE && n.object?.kind === "image"
          ? { ...n, object: { ...n.object, url: "https://files.test/signed-again" } }
          : n,
      ),
    }));
    await b.store.undo();
    expect(b.sent.map(([one]) => one)).toEqual([
      {
        op: "redraw",
        id: IMAGE,
        object: { kind: "image", fileKey: "boards/b/files/a.png", angle: 30 },
        format: 2,
      },
      {
        op: "redraw",
        id: IMAGE,
        object: { kind: "image", fileKey: "boards/b/files/a.png" },
        format: 2,
      },
    ]);
  });
});
