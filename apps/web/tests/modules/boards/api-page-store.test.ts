import { describe, expect, it, mock } from "bun:test";
import type { PageChange as WireChange } from "@app/data/modules/boards/hooks";
import type { BoardObject, PageChangesResultDTO, PageDTO } from "@app/types/modules/boards/dto";
import { nodeChangeSchema, screenChangeSchema } from "@app/types/modules/boards/inputs";
import { ApiPageStore, fromVersion } from "@/modules/boards/api-page-store";
import type { PageChange } from "@/modules/boards/engine/changes";
import type { PageSnapshot } from "@/modules/boards/engine/page-store";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const baseOf = (store: ApiPageStore, change: WireChange) =>
  (store.withBase(change) as { base?: unknown }).base;
const PAGE = id(1);
const ZONE = id(2);
const SECTION = id(3);
const INNER = id(4);
const NOTE = id(5);

const node = (
  nodeId: string,
  kind: "zone" | "section" | "object",
  parentId: string | null,
  depth: number,
  x: number,
  size: number,
): PageDTO["nodes"][number] => ({
  id: nodeId,
  kind,
  parentId,
  depth,
  name: nodeId.slice(-1),
  x,
  y: x,
  w: size,
  h: size,
  object: kind === "object" ? { kind: "note", text: "Bonjour" } : null,
  revision: 1,
  color: null,
});

const page = (revision = 1): PageDTO => ({
  id: PAGE,
  boardId: id(9),
  name: "Maquettes",
  position: 0,
  nodes: [
    node(INNER, "section", SECTION, 2, 300, 100),
    node(ZONE, "zone", null, 0, 0, 1000),
    node(SECTION, "section", ZONE, 1, 100, 600),
    node(NOTE, "object", null, 0, 320, 20),
  ],
  screens: [],
  far: null,
  revision,
});

function store() {
  const sent: WireChange[][] = [];
  const s = new ApiPageStore(
    page(),
    mock((...changes: WireChange[]) => void sent.push(changes)),
  );
  return { s, sent };
}

/** Each of these moved by 50 and 20, as a gesture hands them over. */
const moves = (ids: readonly string[], page: PageSnapshot): PageChange[] =>
  ids.map((one) => {
    const { x = 0, y = 0 } = page.nodes.get(one) ?? {};
    return { type: "node.move", id: one, x: x + 50, y: y + 20 };
  });

describe("the page over the API", () => {
  it("applies a gesture at once and sends it as one batch, a container's move before what it holds", () => {
    const { s, sent } = store();
    // Deepest first: the server would move the inner section twice.
    const result = s.apply(moves([NOTE, INNER, SECTION, ZONE], s.read()));
    expect(result.skipped).toEqual([]);
    expect(s.read().nodes.get(INNER)?.x).toBe(350);
    expect(sent).toHaveLength(1);
    const order = sent[0]?.map((c) => ("id" in c ? c.id : "")) ?? [];
    expect(order.toSorted()).toEqual([ZONE, SECTION, INNER, NOTE].toSorted());
    expect(order.indexOf(ZONE) < order.indexOf(SECTION)).toBe(true);
    expect(order.indexOf(SECTION) < order.indexOf(INNER)).toBe(true);
    expect(sent[0]).toContainEqual({ op: "move", id: ZONE, x: 50, y: 20 });
  });

  it("leaves out of a gesture larger than a batch what its containers carry, and nothing else", () => {
    const sent: WireChange[][] = [];
    const held = Array.from({ length: 1200 }, (_, at) =>
      node(id(100 + at), "object", SECTION, 0, 150 + (at % 400), 10),
    );
    const s = new ApiPageStore(
      { ...page(), nodes: [...page().nodes, ...held] },
      (...changes) => void sent.push(changes),
    );
    const [stray, ...carried] = held.map((one) => one.id);
    s.apply([
      { type: "node.move", id: stray ?? "", x: 500, y: 500 },
      ...moves([ZONE, SECTION, INNER, NOTE, ...carried], s.read()),
    ]);
    // The zone carries its sections and their drawings; the note nothing holds, and the drawing
    // that went elsewhere, say their own place.
    expect(sent[0]?.map((change) => "id" in change && change.id).toSorted()).toEqual(
      [ZONE, NOTE, held[0]?.id ?? ""].toSorted(),
    );
  });

  it("leaves a drawing in its section wherever it is put, clear of it or not: a hand says which it is in", () => {
    const { s, sent } = store();
    s.replace({ ...page(2), nodes: [...page().nodes, node(id(6), "object", SECTION, 0, 150, 20)] });
    s.apply([{ type: "node.move", id: id(6), x: 5000, y: 200 }]);
    expect(sent).toEqual([[{ op: "move", id: id(6), x: 5000, y: 200 }]]);
  });

  it("gives a hold the base of what it writes: a section's look, a screen's one facet", () => {
    const { s } = store();
    const read = s.read().revision;
    expect(s.withBase({ op: "hold", id: ZONE, locked: true })).toMatchObject({ base: read });
    const hold = { op: "hold" as const, id: ZONE, layer: 2 };
    s.answered([hold], { revision: read + 4, applied: 1, skipped: [] });
    expect(baseOf(s, { op: "rename", id: ZONE, name: "x" })).toBe(read + 4);
    expect(baseOf(s, { op: "move", id: ZONE, x: 0, y: 0 })).toBe(read);
    const held = { op: "holdScreen" as const, id: id(50), layer: 2 };
    s.answered([held], { revision: read + 5, applied: 1, skipped: [] });
    expect(baseOf(s, { op: "moveScreen", id: id(50), x: 0, y: 0 })).toBe(read + 5);
  });

  it("gives a reparent the place its section ends at, as the wire asks", () => {
    const { s, sent } = store();
    s.apply([
      { type: "node.move", id: INNER, x: 150, y: 150 },
      { type: "node.reparent", id: INNER, parentId: ZONE },
    ]);
    expect(sent[0]).toEqual([
      { op: "move", id: INNER, x: 150, y: 150 },
      { op: "reparent", id: INNER, parentId: ZONE, x: 150, y: 150 },
    ]);
    expect(s.read().nodes.get(INNER)?.depth).toBe(1);
  });

  it("sends a section's way out of its zone as a reparent to the page, where it becomes the ground itself", () => {
    const { s, sent } = store();
    s.apply([
      { type: "node.move", id: INNER, x: 5000, y: 150 },
      { type: "node.reparent", id: INNER, parentId: null },
    ]);
    expect(sent[0]).toEqual([
      { op: "move", id: INNER, x: 5000, y: 150 },
      { op: "reparent", id: INNER, parentId: null, x: 5000, y: 150 },
    ]);
    const out = s.read().nodes.get(INNER);
    expect([out?.kind, out?.parentId, out?.depth]).toEqual(["zone", null, 0]);
  });

  it("sends nothing for a gesture the page refused, and keeps its snapshot", () => {
    const { s, sent } = store();
    const before = s.read();
    // A zone put inside the section it holds would hold itself.
    const result = s.apply([{ type: "node.reparent", id: ZONE, parentId: SECTION }]);
    expect(result.skipped.map((r) => r.reason)).toEqual(["PARENT_CYCLE"]);
    expect([sent.length, s.read()]).toEqual([0, before]);
  });

  it("draws the page read again only when its revision moved", () => {
    const { s } = store();
    const listener = mock(() => {});
    s.subscribe(listener);
    s.receive(page(1));
    expect(listener).not.toHaveBeenCalled();
    s.receive({ ...page(2), nodes: [] });
    expect([listener.mock.calls.length, s.read().nodes.size, s.read().revision]).toEqual([1, 0, 2]);
  });

  it("never takes an older read for a newer one, its own applies counted apart", () => {
    const { s } = store();
    s.apply([{ type: "node.move", id: ZONE, x: 5, y: 5 }]);
    s.apply([{ type: "node.move", id: ZONE, x: 6, y: 6 }]);
    // The local count passed the server's revision: a read at revision 2 is still newer than 1.
    s.receive({ ...page(2), nodes: [] });
    expect(s.read().nodes.size).toBe(0);
    // A late answer read before it is ignored.
    s.receive(page(1));
    expect(s.read().nodes.size).toBe(0);
    // After a refused batch, the page as read replaces what was drawn, whatever its revision.
    s.replace(page(2));
    expect(s.read().nodes.size).toBe(4);
    // But never with a read older than the last: it would pin a page the server moved past.
    s.replace({ ...page(1), nodes: [] });
    expect(s.read().nodes.size).toBe(4);
  });

  it("takes a screen's newer content from a read at the same revision, never its place", () => {
    const SCREEN = id(7);
    const place = (
      version: number,
      x: number,
      imageAt: string | null,
      clipUrl: string | null = null,
    ) => ({
      id: SCREEN,
      parentId: null,
      title: "Accueil",
      x,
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
      path: "accueil.html",
      url: `https://screens.test/accueil.html?v=${version}`,
      imageUrl: imageAt ? "https://store.test/a.png" : null,
      clipUrl,
      imageAt,
      imageW: imageAt ? 390 : null,
      version,
      writtenAt: "2026-12-07T10:00:00.000Z",
      writtenByAgent: false,
      revision: 1,
    });
    const s = new ApiPageStore({ ...page(), screens: [place(1, 0, null)] }, () => {});
    // Moved here, not yet sent.
    s.apply([{ type: "screen.move", id: SCREEN, x: 500, y: 0 }]);
    // A part it includes written again, its image drawn: the page's revision did not move.
    s.receive({ ...page(), screens: [place(2, 0, "2026-12-07T10:01:00.000Z")] });
    const now = s.read().screens.get(SCREEN);
    expect([now?.x, now?.version, now?.url, now?.previewUrl]).toEqual([
      500,
      "2",
      "https://screens.test/accueil.html?v=2",
      "https://store.test/a.png",
    ]);
    // What the copies a browser keeps of its picture are filed under: when it was drawn.
    expect(now?.drawing).toBe("2026-12-07T10:01:00.000Z");
    // Its sharp image, made after its drawing by the catch-up of older ones.
    s.receive({
      ...page(),
      screens: [
        { ...place(2, 0, "2026-12-07T10:01:00.000Z"), sharpUrl: "https://store.test/sharp.webp" },
      ],
    });
    expect(s.read().screens.get(SCREEN)).toMatchObject({
      x: 500,
      sharpUrl: "https://store.test/sharp.webp",
    });
    // What moves in it, recorded once it is drawn: nothing else of it changed.
    expect(now?.clip).toBeNull();
    const clipUrl = "https://screens.test/clips/7.webm?v=1";
    s.receive({ ...page(), screens: [place(2, 0, "2026-12-07T10:01:00.000Z", clipUrl)] });
    expect(s.read().screens.get(SCREEN)).toMatchObject({
      x: 500,
      clip: { url: clipUrl, h: 844, scale: 1 },
    });
    // An older content never comes back.
    s.receive({ ...page(), screens: [place(1, 0, null)] });
    expect(s.read().screens.get(SCREEN)?.version).toBe("2");
    // What a drawing found goes with it (BRD-66), as the still of one its viewport sizes, and
    // leaves with the next.
    const stillUrl = "https://store.test/a.png?still";
    const wide = { ...place(3, 0, "2026-12-07T10:02:00.000Z"), stillUrl };
    s.receive({ ...page(), screens: [{ ...wide, faults: ["too_wide" as const] }] });
    expect(s.read().screens.get(SCREEN)).toMatchObject({ drawnWarnings: ["too_wide"], stillUrl });
    s.receive({ ...page(), screens: [place(4, 0, "2026-12-07T10:03:00.000Z")] });
    expect(s.read().screens.get(SCREEN)).toMatchObject({ drawnWarnings: [], stillUrl: null });
    // Its place in the page's far view, where it stood there and not where a hand took it.
    const far = { url: "https://screens.test/sheets/p.webp?v=5", x: 8, y: 9, w: 96, h: 208 };
    const tiles = { tiles: "https://screens.test/sheets/p", drawn: { "1/0_0": 5 } };
    const seen = { ...place(5, 0, "2026-12-07T10:04:00.000Z"), far };
    s.receive({ ...page(), far: tiles, screens: [seen] });
    expect(s.read().far).toEqual(tiles);
    expect(s.read().screens.get(SCREEN)).toMatchObject({
      x: 500,
      far: { ...far, box: { x: 0, y: 0, w: 390, h: 844 } },
    });
  });

  it("names no drawing on a version's page, whose pictures a browser then keeps none of", () => {
    const shown = fromVersion(
      {
        id: id(9),
        name: "Page 1",
        nodes: [],
        screens: [
          {
            id: id(7),
            parentId: null,
            title: "Accueil",
            x: 0,
            y: 0,
            w: 390,
            h: 844,
            url: "https://screens.test/accueil.html",
            imageUrl: "https://store.test/then.png",
            imageW: 390,
            state: "changed",
          },
        ],
      } as Parameters<typeof fromVersion>[0],
      { changed: "modifié", gone: "retiré" },
    );
    // Its picture is another drawing's under the same word each time: filed, it would be drawn
    // for the next version looked at, and for the board itself.
    expect(shown.screens.get(id(7))?.previewUrl).toBe("https://store.test/then.png");
    expect(shown.screens.get(id(7))?.drawing ?? null).toBeNull();
  });

  it("holds a drawing as the API gives it, and sends it back without the addresses of its files", () => {
    const { s, sent } = store();
    const film: BoardObject = {
      kind: "image",
      fileKey: "poster.webp",
      url: "https://store.test/poster?signed=1",
      video: { fileKey: "film.mp4", url: "https://store.test/film?signed=1" },
    };
    s.replace({ ...page(2), nodes: [{ ...node(NOTE, "object", null, 0, 0, 20), object: film }] });
    expect(s.read().nodes.get(NOTE)?.object).toEqual(film);
    s.apply([{ type: "node.redraw", id: NOTE, object: { ...film, angle: 30 } }]);
    const object: BoardObject = {
      kind: "image",
      fileKey: "poster.webp",
      video: { fileKey: "film.mp4" },
      angle: 30,
    };
    expect(sent).toEqual([[{ op: "redraw", id: NOTE, object, format: 2 }]]);
  });
});

/**
 * BRD-29, BRD-30: per object and facet, the page revision
 * through which the drawn page knows it, sent as each change's `base`.
 */
describe("what the tab has seen", () => {
  const answer = (revision: number, skipped: PageChangesResultDTO["skipped"] = []) => ({
    revision,
    applied: 1,
    skipped,
  });
  const move = (nodeId: string): WireChange => ({ op: "move", id: nodeId, x: 0, y: 0 });

  it("a drawn read is every object's base", () => {
    const { s } = store();
    expect(baseOf(s, move(ZONE))).toBe(1);
    s.receive(page(4));
    expect(baseOf(s, move(ZONE))).toBe(4);
  });

  it("my answered move, then a move of the same zone: its base is the answer's revision", () => {
    const { s } = store();
    s.answered([move(ZONE)], answer(5));
    expect(baseOf(s, move(ZONE))).toBe(5);
    expect(baseOf(s, { op: "rename", id: ZONE, name: "Z" })).toBe(1);
    expect(baseOf(s, move(SECTION))).toBe(1);
    // A remove writes both: a base per facet, so my own move never sets my delete aside.
    s.answered([move(NOTE)], answer(6));
    expect(baseOf(s, { op: "remove", id: NOTE })).toEqual({ place: 6, look: 1 });
  });

  it("a container's delete knows its place through the last read drawn, whatever my answers saw", () => {
    const { s } = store();
    // My resize of the section answered at 11, then my move of the zone and all it carries at 12:
    // another's screen put or made inside meanwhile was carried and stamped by them, unseen.
    s.answered([{ op: "resize", id: SECTION, x: 0, y: 0, w: 1, h: 1 }], answer(11));
    s.answered([move(ZONE), move(SECTION), move(INNER)], answer(12));
    expect(baseOf(s, { op: "remove", id: SECTION })).toEqual({ place: 1, look: 1 });
    expect(baseOf(s, { op: "remove", id: ZONE })).toEqual({ place: 1, look: 1 });
    // An object holds nothing: its place as my answers saw it.
    s.answered([move(NOTE)], answer(13));
    expect(baseOf(s, { op: "remove", id: NOTE })).toEqual({ place: 13, look: 1 });
    // A read drawn moves it.
    s.receive(page(14));
    expect(baseOf(s, { op: "remove", id: ZONE })).toEqual({ place: 14, look: 14 });
  });

  it("a change set aside is not seen: its base stays the read's", () => {
    const { s } = store();
    s.answered([move(ZONE)], answer(5, [{ id: ZONE, reason: "changed", facet: "place" }]));
    expect(baseOf(s, move(ZONE))).toBe(1);
  });

  it("move then reparent of T, the reparent `gone`: T's place seen at the answer", () => {
    const { s } = store();
    s.answered(
      [move(SECTION), { op: "reparent", id: SECTION, parentId: INNER, x: 0, y: 0 }],
      answer(5, [{ id: SECTION, reason: "gone" }]),
    );
    expect(baseOf(s, move(SECTION))).toBe(5);
  });

  it("my answered restore, then a move of that zone: its base is the answer's; what it holds keeps the read's", () => {
    const { s } = store();
    s.answered([{ op: "restore", id: ZONE }], answer(5));
    // Its delete, a container's: the last read drawn, for what it holds I may not have seen.
    expect(baseOf(s, { op: "remove", id: ZONE })).toEqual({ place: 1, look: 1 });
    expect(baseOf(s, move(ZONE))).toBe(5);
    expect(baseOf(s, move(SECTION))).toBe(1);
  });

  it("my restore answered skipped: nothing seen, the read's base kept", () => {
    const { s } = store();
    s.answered([{ op: "restore", id: ZONE }], answer(5, [{ id: ZONE, reason: "gone" }]));
    expect(baseOf(s, move(ZONE))).toBe(1);
  });

  it("my release answered: what the container held, which it stamped, is seen at the answer", () => {
    const { s, sent } = store();
    s.apply([{ type: "node.remove", id: SECTION, release: true }]);
    const batch = sent.at(-1) ?? [];
    expect(batch).toContainEqual({ op: "remove", id: SECTION, release: true });
    s.answered(batch, answer(5));
    expect(baseOf(s, move(INNER))).toBe(5);
    expect(baseOf(s, move(NOTE))).toBe(1);
  });

  it("my answered create: seen on both facets", () => {
    const { s } = store();
    const made = id(7);
    s.answered(
      [{ op: "create", id: made, kind: "zone", parentId: null, name: "", x: 0, y: 0, w: 1, h: 1 }],
      answer(5),
    );
    expect(baseOf(s, { op: "remove", id: made })).toEqual({ place: 5, look: 5 });
  });

  it("a read at my answer's revision, after a set-aside: drawn whole, the thing where the other left it", () => {
    const { s } = store();
    s.apply([{ type: "node.move", id: NOTE, x: 900, y: 900 }]);
    s.answered([move(NOTE)], answer(5, [{ id: NOTE, reason: "changed", facet: "place" }]));
    s.receive(page(5));
    expect(s.read().nodes.get(NOTE)).toMatchObject({ x: 320, y: 320 });
    expect(baseOf(s, move(NOTE))).toBe(5);
  });

  it("a read below my answer's revision, arriving after it: not drawn, bases kept", () => {
    const { s } = store();
    s.apply([{ type: "node.move", id: NOTE, x: 900, y: 900 }]);
    s.answered([move(NOTE)], answer(5));
    s.receive(page(3));
    s.replace(page(4));
    expect(s.read().nodes.get(NOTE)).toMatchObject({ x: 900, y: 900 });
    expect(baseOf(s, move(NOTE))).toBe(5);
    expect(baseOf(s, move(ZONE))).toBe(1);
  });

  it("every op the store can emit carries `base` but `create` and `restore`", () => {
    const { s } = store();
    const ops = [...nodeChangeSchema.options, ...screenChangeSchema.options].map((option) =>
      "options" in option ? "create" : option.shape.op.value,
    );
    for (const op of new Set(ops)) {
      const base = baseOf(s, { op, id: ZONE } as WireChange);
      if (op === "create" || op === "restore") expect(base).toBeUndefined();
      else if (op === "remove") expect(base).toEqual({ place: 1, look: 1 });
      else expect([op, base]).toEqual([op, 1]);
    }
  });
});
